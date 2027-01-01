/** Confirms, shortens and seals a failure, whatever kind of trial it came from. No planner takes part. */
import { randomUUID } from 'node:crypto'
import { shrink } from '../../libs/replay/index.ts'
import { fingerprint } from './contract.ts'
import type { EndingOf, ProblemShape, RunLimits, RunRecord, Step } from './runner.ts'

/** Why a question stayed open. None of these is a pass. */
export type Unanswered = Exclude<EndingOf<never, ProblemShape>['status'], 'failed' | 'completed'>

export interface Replay<Session> {
  record: Session
  /** `passed` only if the rule that once failed was checked again and held. */
  status: 'failed' | 'passed' | Unanswered
  signature: string | null
}

/** Runs the actions once from a fresh state. */
export type Replayer<Action, Session> =
  (actions: readonly Action[], build: 'candidate' | 'base', runId: string) => Promise<Replay<Session>>

export interface ReplayLimits {
  signal?: AbortSignal
  /** How long closing a session may take. */
  cleanupMs?: number
}

export type Proof<Session> =
  | { status: 'regression' | 'failing_base'; replays: [Replay<Session>, Replay<Session>, Replay<Session>] }
  /** The two candidate runs did not both show the recorded failure. */
  | { status: 'intermittent' | 'not_reproduced'; replays: Replay<Session>[] }
  /** The candidate fails as recorded, but the base fails in some other way. */
  | { status: 'control_differs'; replays: Replay<Session>[] }
  | { status: 'unavailable'; reason: Unanswered; replays: Replay<Session>[] }

/** Names the first replay that gave no answer, if there is one. */
function unavailable<Session>(replays: Replay<Session>[]) {
  for (const { status } of replays) {
    if (status !== 'failed' && status !== 'passed') return { status: 'unavailable' as const, reason: status, replays }
  }
  return undefined
}

/** Twice on the candidate, and only if both agree once on the base. Every run starts fresh. */
export async function prove<Action, Session>(
  replay: Replayer<Action, Session>, actions: readonly Action[], signature: string, tag: string,
): Promise<Proof<Session>> {
  const first = await replay(actions, 'candidate', `${tag}-candidate-1`)
  const second = await replay(actions, 'candidate', `${tag}-candidate-2`)
  const replays = [first, second]
  const missing = unavailable(replays)
  if (missing) return missing
  const matching = replays.filter((each) => each.signature === signature).length
  if (matching < 2) {
    const isSteady = matching === 0 && first.signature === second.signature
    return { status: isSteady ? 'not_reproduced' : 'intermittent', replays }
  }
  const control = await replay(actions, 'base', `${tag}-control`)
  const uncontrolled = unavailable([control])
  if (uncontrolled) return { ...uncontrolled, replays: [first, second, control] }
  if (control.status === 'passed') return { status: 'regression', replays: [first, second, control] }
  return control.signature === signature
    ? { status: 'failing_base', replays: [first, second, control] }
    : { status: 'control_differs', replays: [first, second, control] }
}

interface Search<Action, Session> {
  recorded: readonly Step<Action>[]
  signature: string
  replay: Replayer<Action, Session>
  tag: string
  /** How many replays the search for a shorter sequence may use. */
  maxReplays: number
  /** Proves the whole sequence before shortening it. Costs three more fresh states. */
  confirmFirst: boolean
  /** Saves a replay when these actions cannot show the failure. */
  couldFail?: (actions: readonly Action[]) => boolean
}

export interface Minimized<Action, Session> {
  proof: Proof<Session>
  actions: readonly Action[]
  /** False when the limit was reached first. The sequence still fails, but may hold needless steps. */
  isMinimal: boolean
  replays: number
}

/** While shortening, `blocked` and `nothing_checked` are answers too: the steps left out were needed. */
const ANSWERS: readonly string[] = ['failed', 'passed', 'blocked', 'nothing_checked']

/** Leaves steps out while exactly the same failure stays, and then proves what is left. */
export async function minimize<Action, Session>(
  { recorded, signature, replay, tag, maxReplays, confirmFirst, couldFail = () => true }: Search<Action, Session>,
): Promise<Minimized<Action, Session>> {
  // An action that was not offered changed nothing.
  const original = recorded.filter(({ outcome }) => outcome === 'performed').map(({ action }) => action)
  let replays = 0
  if (confirmFirst) {
    const proof = await prove(replay, original, signature, `${tag}-confirm`)
    replays += proof.replays.length
    if (proof.status !== 'regression' && proof.status !== 'failing_base') return { proof, actions: original, isMinimal: false, replays }
  }
  const search = { count: 0, isCutShort: false, stuck: new Array<Replay<Session>>() }
  const actions = await shrink(original, async (kept) => {
    if (kept === original) return true
    if (search.stuck.length > 0 || !couldFail(kept)) return false
    if (search.count >= maxReplays) {
      search.isCutShort = true
      return false
    }
    search.count += 1
    const attempt = await replay(kept, 'candidate', `${tag}-shrink-${search.count}`)
    if (!ANSWERS.includes(attempt.status)) search.stuck.push(attempt)
    return attempt.signature === signature
  })
  replays += search.count
  const stuck = unavailable(search.stuck)
  if (stuck) return { proof: stuck, actions, isMinimal: false, replays }
  const proof = await prove(replay, actions, signature, `${tag}-minimized`)
  return { proof, actions, isMinimal: !search.isCutShort, replays: replays + proof.replays.length }
}

export type Reduction<Case, Session> =
  | { status: 'frozen'; case: Case; digest: string; replays: number }
  /** No case. The trial still holds the sequence that failed once. */
  | {
    status: Exclude<Proof<Session>['status'], 'regression' | 'failing_base'>
    reason: Unanswered | null
    replays: number
    runs: Replay<Session>[]
  }

/** What every case holds, whatever its format. */
interface ProvedFields<Action, Failure> {
  seed: number
  planner: unknown
  originalActions: readonly Step<Action>[]
  actions: readonly Action[]
  minimal: boolean
  failure: Failure
  signature: string
  classification: 'regression' | 'failing_base'
}

/** Two on the candidate, then the control on the base. */
type ProvedRuns<Session> = [Replay<Session>, Replay<Session>, Replay<Session>]

interface CaseShape<Action> {
  caseId: string
  assertionVersion: string
  fixtureFingerprint: string
  signature: string
  actions: readonly Action[]
}

/** What stays the same in every replay of one failure. */
interface SettingShape {
  /** Only the rule that once failed can make a replay pass. */
  failure: { assertion: string }
  maxMs: number
}

export interface ReplayRequest<Action> extends Omit<RunLimits<Action>, 'onAction'> {
  actions: readonly Action[]
  build: 'candidate' | 'base'
  runId: string
  /** What was used before and is not fresh any more. */
  used: Set<string>
}

/** One kind of trial: how to run a sequence once, and how to read and describe its cases. */
export interface TrialKind<Action, Failure, Session, Setting, Options, Case> {
  run(setting: Setting, options: Options, request: ReplayRequest<Action>): Promise<Session>
  /** False for a session that cannot speak for the recorded one. */
  isComparable?(session: Session, setting: Setting): boolean
  signatureOf(failure: Failure): string
  /** Validates a case. */
  read(source: unknown): Case
  /** What is wrong inside a case that is otherwise intact. */
  contradiction(found: Case): string | undefined
}

/** Everything that can be done with the failures and cases of one kind of trial. */
export function createReducer<
  Action, Failure, Problem extends ProblemShape, Session extends RunRecord<Action, EndingOf<Failure, Problem>>,
  Setting extends SettingShape, Options extends ReplayLimits, Case extends CaseShape<Action>,
>(kind: TrialKind<Action, Failure, Session, Setting, Options, Case>) {
  const digestOf = (source: Case): string => fingerprint(kind.read(source))

  const replayer = (setting: Setting, options: Options, used = new Set<string>()): Replayer<Action, Session> =>
    async (actions, build, runId) => {
      const { signal = new AbortController().signal, cleanupMs = 5_000 } = options
      const budget = { maxActions: actions.length, maxMs: setting.maxMs }
      const record = await kind.run(setting, options, { actions, build, runId, used, budget, strict: true, signal, cleanupMs })
      if (kind.isComparable?.(record, setting) === false) return { record, status: 'mismatch', signature: null }
      const ending: EndingOf<Failure, Problem> = record.ending
      if (ending.status === 'failed') return { record, status: 'failed', signature: kind.signatureOf(ending.failure) }
      if (ending.status !== 'completed') return { record, status: ending.status, signature: null }
      return { record, status: record.checks[setting.failure.assertion] ? 'passed' : 'nothing_checked', signature: null }
    }

  return {
    /** Keep this apart from the case. Whoever changes the case could otherwise change both. */
    digestOf,
    /** Reads a case and refuses one that is not exactly what was frozen, or that contradicts itself. */
    openCase(source: unknown, digest: string): Case {
      const found = kind.read(source)
      if (digestOf(found) !== digest) throw new Error('the case is not the one that was frozen')
      const problem = kind.contradiction(found)
      if (problem !== undefined) throw new Error(problem)
      return found
    },
    /** Shortens and proves the failure of a trial, and freezes it. `write` adds what only this kind of case holds. */
    async reduce(
      { runId, ending, actions: recorded, seed, planner }: Session & { seed: number; planner: unknown },
      { settingFor, used, options, couldFail = () => true, ...limits }: Pick<Search<Action, Session>, 'maxReplays' | 'confirmFirst'> & {
        settingFor: (failure: Failure) => Setting
        used: Set<string>
        options: Options
        couldFail?: (failure: Failure, actions: readonly Action[]) => boolean
      },
      write: (proved: ProvedFields<Action, Failure>, runs: ProvedRuns<Session>) => unknown,
    ): Promise<Reduction<Case, Session>> {
      const ended: EndingOf<Failure, Problem> = ending
      if (ended.status !== 'failed') throw new Error('only a failed trial can be reduced')
      const { failure } = ended
      const signature = kind.signatureOf(failure)
      const { proof, actions, isMinimal, replays } = await minimize({
        ...limits, recorded, signature, tag: runId, replay: replayer(settingFor(failure), options, used),
        couldFail: (kept) => couldFail(failure, kept),
      })
      if (proof.status !== 'regression' && proof.status !== 'failing_base') {
        return { status: proof.status, reason: proof.status === 'unavailable' ? proof.reason : null, replays, runs: proof.replays }
      }
      const proved = { seed, planner, originalActions: recorded, actions, minimal: isMinimal, failure, signature, classification: proof.status }
      const frozen = kind.read(write(proved, proof.replays))
      return { status: 'frozen', case: frozen, digest: digestOf(frozen), replays }
    },
    /** Repeats the whole proof. It reproduces the case when the status equals the case's classification. */
    reproduce: (source: Case, setting: Setting, options: Options): Promise<Proof<Session>> =>
      prove(replayer(setting, options), source.actions, source.signature, `${source.caseId}-replay-${randomUUID()}`),
    /** One run on some other build, such as a repair. Never counts as a reproduction. */
    async compare<Details>(source: Case, setting: Setting, options: Options, describe: (replay: Replay<Session>) => Details) {
      const { caseId, actions, assertionVersion, fixtureFingerprint } = source
      const replay = await replayer(setting, options)(actions, 'candidate', `${caseId}-compare-${randomUUID()}`)
      return { purpose: 'comparison' as const, caseDigest: digestOf(source), assertionVersion, fixtureFingerprint, ...describe(replay) }
    },
  }
}
