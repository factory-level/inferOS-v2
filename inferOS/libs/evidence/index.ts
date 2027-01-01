/** Decides what recorded runs say about one candidate. Evidence from any other revision is history. */
import { z } from 'zod'

/** What a run has to show: good work accepted, a mistake caught, the same work repaired, no verdict when it cannot run. */
export const KINDS = ['positive', 'planted', 'corrected', 'unavailable'] as const
export type Kind = (typeof KINDS)[number]

/** Everything that has to be equal before a run counts for a candidate. */
export const identity = z.strictObject({
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  /** Fingerprint of the rules, settings, hooks and workflows in that commit. */
  policy: z.string().min(1),
  /** Fingerprint of the cases, planted mistakes and runner. */
  fixtures: z.string().min(1),
  /** Versions of the tools that gave the answers. */
  tools: z.string().min(1),
})
export type Identity = z.infer<typeof identity>

export const run = z.strictObject({
  at: z.iso.datetime(),
  case: z.string().min(1),
  kind: z.enum(KINDS),
  base: z.string().regex(/^[0-9a-f]{40}$/),
  ...identity.shape,
  expectedExit: z.int().min(0),
  /** Null when the command did not run to its end. */
  exit: z.int().nullable(),
  /** Expected texts that were not printed. */
  missing: z.array(z.string()),
  /** The lines that show it, or why it did not run. */
  observed: z.string(),
  seconds: z.number().min(0),
  attempts: z.int().min(1),
  intervention: z.string().min(1),
})
export type Run = z.infer<typeof run>

/** Worked out here and never stored, so a record cannot claim more than its own facts. `unverified`: no verdict. */
export function resultOf({ expectedExit, exit, missing }: Run): 'passed' | 'failed' | 'unverified' {
  if (exit === null) return 'unverified'
  if (exit === expectedExit) return missing.length === 0 ? 'passed' : 'failed'
  // Every tool here exits with 2 when it could not reach a verdict.
  return exit === 2 ? 'unverified' : 'failed'
}

function explain(item: Run): string {
  if (item.exit === null) return item.observed
  const absent = item.missing.map((text) => `, did not print "${text}"`).join('')
  return `exit ${item.exit}, expected ${item.expectedExit}${absent}`
}

/** `required` decides the candidate. The rest is shown and never counted as a pass of something required. */
export type Force = 'required' | 'advisory' | 'rehearsal' | 'experiment'

export interface Claim {
  id: string
  force: Force
  cases: readonly { id: string; kind: Kind }[]
  /** What no case here can show. Anything listed keeps the claim pending. */
  open: readonly string[]
}

export type Verdict = 'pass' | 'fail' | 'pending'

export interface Judgement {
  verdict: Verdict
  reasons: string[]
  /** The newest run of each case for exactly this candidate. */
  current: Run[]
  /** Runs left out because something about them belongs to another candidate. */
  historical: Run[]
}

const PARTS = ['commit', 'policy', 'fixtures', 'tools'] as const

/** The parts of a run's identity that are not the candidate's. */
export function differences(of: Identity, candidate: Identity): string[] {
  return PARTS.filter((part) => of[part] !== candidate[part])
}

export function judge(claim: Claim, runs: readonly Run[], candidate: Identity): Judgement {
  const ours = runs.filter(({ case: id }) => claim.cases.some((item) => item.id === id))
  const matching = ours.filter((item) => differences(item, candidate).length === 0)
  const reasons: string[] = []
  const current: Run[] = []
  let failed = false
  for (const { id, kind } of claim.cases) {
    const latest = matching.filter((item) => item.case === id && item.kind === kind)
      .reduce<Run | undefined>((newest, item) => (newest === undefined || item.at >= newest.at ? item : newest), undefined)
    if (latest === undefined) {
      const old = ours.filter((item) => item.case === id).at(-1)
      reasons.push(old === undefined ? `${id}: not run` : `${id}: last run differs in ${differences(old, candidate).join(', ') || 'kind'}`)
      continue
    }
    current.push(latest)
    const result = resultOf(latest)
    if (result === 'passed') continue
    failed ||= result === 'failed'
    reasons.push(`${id}: ${result}, ${explain(latest)}`)
  }
  for (const kind of KINDS) {
    if (!claim.cases.some((item) => item.kind === kind)) reasons.push(`no ${kind} case`)
  }
  reasons.push(...claim.open)
  return {
    verdict: failed ? 'fail' : reasons.length > 0 ? 'pending' : 'pass',
    reasons, current, historical: ours.filter((item) => !matching.includes(item)),
  }
}

/** One failure fails the candidate. Anything else short of a pass leaves it pending. Only required claims count. */
export function overall(judged: readonly { force: Force; verdict: Verdict }[]): Verdict {
  const required = judged.filter(({ force }) => force === 'required')
  if (required.some(({ verdict }) => verdict === 'fail')) return 'fail'
  return required.length > 0 && required.every(({ verdict }) => verdict === 'pass') ? 'pass' : 'pending'
}

/** What GitHub was seen to require on a branch. */
export const branchSettings = z.strictObject({
  capturedAt: z.iso.datetime(),
  source: z.string().min(1),
  branch: z.string().min(1),
  requiredChecks: z.array(z.string()),
  /** From here on, null when what was read did not say. */
  upToDateBeforeMerge: z.boolean().nullable(),
  appliesToAdmins: z.boolean().nullable(),
  pullRequestReviewRequired: z.boolean().nullable(),
})
export type BranchSettings = z.infer<typeof branchSettings>

/** Ways a change could reach the branch with a required job red, missing or out of date. */
export function settingGaps(settings: BranchSettings, expected: readonly string[]): string[] {
  const gap = (value: boolean | null, off: string) => (value === null ? [`not known whether ${off}`] : value ? [] : [off])
  return [
    ...expected.filter((name) => !settings.requiredChecks.includes(name)).map((name) => `not required: ${name}`),
    ...gap(settings.upToDateBeforeMerge, 'a branch may merge when it is behind'),
    ...gap(settings.appliesToAdmins, 'administrators can bypass the rules'),
    ...gap(settings.pullRequestReviewRequired, 'a pull request can merge without a review'),
  ]
}
