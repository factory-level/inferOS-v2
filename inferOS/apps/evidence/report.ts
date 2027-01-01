/** Writes the evidence matrix from the recorded runs. It reads no clock and no Git, so anyone gets the same text. */
import {
  differences, judge, overall, resultOf, settingGaps, type BranchSettings, type Identity, type Judgement, type Run, type Verdict,
} from '../../libs/evidence/index.ts'
import { PLANNED } from './cases.ts'
import { AREAS, FOLLOW_UPS, ITEMS, LAW_ITEMS, OWNER, REQUIRED_JOBS, RESULTS, type Item } from './claims.ts'

export const COMMAND = 'node inferOS/apps/evidence/cli.ts'

export interface Matrix {
  verdict: Verdict
  text: string
}

interface Judged extends Judgement {
  item: Item
}

const cell = (text: string) => text.replaceAll('|', '\\|')
const row = (...cells: string[]) => `| ${cells.map(cell).join(' | ')} |`
const code = (text: string) => `\`${text.replaceAll('`', "'")}\``
const titleOf = (id: string) => PLANNED.find((planned) => planned.id === id)?.title ?? id

export function renderMatrix(
  { base, candidate, runs, settings }: { base: string; candidate: Identity; runs: readonly Run[]; settings: BranchSettings },
): Matrix {
  const judged = ITEMS.map((item): Judged => ({ item, ...judge(item, runs, candidate) }))
  const verdict = overall(judged.map(({ item, verdict: each }) => ({ force: item.force, verdict: each })))
  const count = (wanted: Verdict) => judged.filter(({ verdict: each }) => each === wanted).length
  const select = (items: readonly Item[]) => judged.filter(({ item }) => items.includes(item))
  const spent = judged.flatMap(({ current }) => current).reduce((sum, { seconds }) => sum + seconds, 0)
  const interventions = judged.flatMap(({ current }) => current).filter(({ intervention }) => intervention !== 'none')
  const gaps = settingGaps(settings, REQUIRED_JOBS)

  const text = [
    '# M0.1 evidence matrix',
    '',
    `Written by ${code(`${COMMAND} report`)}. Do not edit by hand. [How to read and repeat it](README.md).`,
    '',
    `**Candidate verdict: ${verdict}.** ${count('pass')} pass, ${count('fail')} fail, ${count('pending')} pending.`,
    'Only items that count as `required` decide it. Pending is not a pass.',
    '',
    `- Base: ${code(base)}`,
    `- Candidate: ${code(candidate.commit)}`,
    `- Policy fingerprint: ${code(candidate.policy)}`,
    `- Fixture fingerprint: ${code(candidate.fixtures)}`,
    `- Tools: ${candidate.tools}`,
    `- Time in the counted runs: ${spent.toFixed(0)} s. Manual interventions: ${interventions.length}`,
    '',
    '## The 12 laws', '', ...table(select(LAW_ITEMS)),
    '', '## Checklist follow-ups', '',
    ...AREAS.map((area) => `- **${area}:** ${judged.filter(({ item }) => item.area === area).map(({ item }) => item.id).join(', ')}`),
    '', ...table(select(FOLLOW_UPS)),
    '', '## Performance and security', '', ...table(select(RESULTS)),
    '', `## Rules on ${settings.branch}`, '',
    `Seen ${settings.capturedAt}, from ${settings.source}. Read them again before a decision.`, '',
    ...(gaps.length === 0 ? ['No gap was seen.'] : gaps.map((gap) => `- ${gap}`)),
    '', '## Details',
    ...judged.flatMap((each) => details(each, candidate)),
  ]
  return { verdict, text: `${text.join('\n')}\n` }
}

function table(judged: readonly Judged[]): string[] {
  return [
    '| ID | What | Issue | Counts as | Verdict | Next adopter |', '|---|---|---|---|---|---|',
    ...judged.map(({ item, verdict }) =>
      row(`[${item.id}](#${item.id.toLowerCase()})`, item.title, item.issue, item.force, verdict, item.adopter)),
  ]
}

const describeRun = (each: Run) =>
  `${each.kind}, ${resultOf(each)}: ${titleOf(each.case)} (${code(each.case)}, ${each.seconds.toFixed(1)} s)`

function details({ item, verdict, reasons, current, historical }: Judged, candidate: Identity): string[] {
  return [
    '', `### ${item.id}`, '',
    `**${item.title}: ${verdict}**`, '',
    `- Scope: ${item.scope}. Area: ${item.area}. Owner: ${OWNER}`,
    `- Stage: ${item.stage}. Trigger: ${item.trigger}`,
    `- Command: ${item.command.startsWith('node ') ? code(item.command) : item.command}`,
    ...(item.expected ? [`- Expected: ${item.expected}`] : []),
    `- On failure: ${item.onFailure}`,
    `- Residual risk: ${item.risk}`,
    ...(item.elsewhere ? [`- Not in this candidate: ${item.elsewhere}`] : []),
    ...reasons.map((reason) => `- Open: ${reason}`),
    ...current.map((each) => `- ${describeRun(each)}${each.observed === '' ? '' : `. ${code(each.observed)}`}`),
    ...historical.map((each) =>
      `- Not counted, other ${differences(each, candidate).join(', ')}, ${code(each.commit.slice(0, 9))}: ${describeRun(each)}`),
  ]
}
