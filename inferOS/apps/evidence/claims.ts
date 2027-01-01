/** What M0.1 has to show: the 12 laws, the follow-ups by checklist area, and eight performance and security results. */
import type { Claim, Force } from '../../libs/evidence/index.ts'
import { EVALUATION as EVALUATION_CLI, PERFORMANCE as PERFORMANCE_CLI, PLANNED, ROLLOUT as ROLLOUT_CLI } from './cases.ts'

export const AREAS = [
  'Codebase design', 'Static analysis', 'Testing', 'Formal methods', 'Runtime', 'Feedback', 'Agent judgment',
] as const
export type Area = (typeof AREAS)[number] | 'Performance' | 'Security'

export interface Item extends Claim {
  issue: string
  title: string
  area: Area
  scope: string
  /** Where it runs today. */
  stage: string
  trigger: string
  command: string
  /** What happens when it fails. */
  onFailure: string
  /** What can still go wrong, even when the verdict is a pass. */
  risk: string
  /** The agreed budget or policy, for the eight results. */
  expected?: string
  adopter: string
  /** Work that exists on a local branch only. It is not evidence for this candidate. */
  elsewhere?: string
}

export const OWNER = 'maintainer'

const PIPELINE = 'pull request, and push to main'
const EDIT = 'every edit, pull request, and push to main'
const VERIFY = 'node inferOS/tooling/verify/cli.ts'
const ROLLOUT = `node ${ROLLOUT_CLI}`
const EVALUATION = `node ${EVALUATION_CLI}`
const PERFORMANCE = `node ${PERFORMANCE_CLI}`
const FIX = 'The author repairs the code and reruns the check.'
const UNREAD_CI = 'the GitHub run of exactly this commit has not been read'
const NOT_BUILT = 'nothing for it is in this commit'

type Draft = Omit<Item, 'cases' | 'open' | 'force'> & { force?: Force; open?: readonly string[] }

const item = ({ force = 'required', open = [], ...rest }: Draft): Item => ({
  ...rest, force, open, cases: PLANNED.filter(({ claim }) => claim === rest.id).map(({ id, kind }) => ({ id, kind })),
})

const stageOf = (id: string) => `${VERIFY} stage ${id}`

export const LAW_ITEMS: readonly Item[] = [
  item({ id: 'L01', issue: 'FAC-495', title: 'Least privilege', area: 'Agent judgment', scope: 'tool calls of both clients', stage: 'client hook, agent-policy', trigger: 'every tool call, and every pull request', command: stageOf('agent-policy'), onFailure: 'The call is refused. A person makes the change.', risk: 'The hooks cover the two clients only, not a person or another program.', adopter: 'M1, Location Gatekeeper (FAC-509)' }),
  item({ id: 'L02', issue: 'FAC-496', title: 'No duplicates', area: 'Static analysis', scope: 'functions in inferOS/', stage: 'duplicates', trigger: EDIT, command: stageOf('duplicates'), onFailure: 'Reuse the function, or a person accepts the pair.', risk: 'A copy that scores below the limit passes.', adopter: 'M1, every new module' }),
  item({ id: 'L03', issue: 'FAC-497', title: 'Import fences and protected files', area: 'Codebase design', scope: 'imports and protected paths', stage: 'imports, and two jobs of their own', trigger: EDIT, command: stageOf('imports'), onFailure: 'Fix the import. A protected change waits for a person.', risk: 'A pull request can change the workflow that checks it.', adopter: 'M1, domains/places' }),
  item({ id: 'L04', issue: 'FAC-498', title: 'Clean tree', area: 'Feedback', scope: 'where a task starts', stage: 'by hand', trigger: 'start of a task', command: 'node inferOS/tooling/task/task.ts start <name>', onFailure: 'The task does not start.', risk: 'Nothing stops work that was not started with the command.', adopter: 'M1, every task' }),
  item({ id: 'L05', issue: 'FAC-499', title: 'Deep interfaces', area: 'Codebase design', scope: 'registered domains', stage: 'entry-points, contracts', trigger: PIPELINE, command: stageOf('contract-sqlite'), onFailure: FIX, risk: 'Only registered operations are covered.', adopter: 'M1, domains/places' }),
  item({ id: 'L06', issue: 'FAC-500', title: 'Regenerate', area: 'Codebase design', scope: 'files marked as generated', stage: 'generated', trigger: PIPELINE, command: stageOf('generated'), onFailure: 'Repair the spec and regenerate.', risk: 'Only files listed in the manifest are compared.', adopter: 'M3, templates' }),
  item({ id: 'L07', issue: 'FAC-501', title: 'Test the tests', area: 'Testing', scope: 'critical domains', stage: 'regressions, mutation', trigger: PIPELINE, command: stageOf('mutation'), onFailure: 'Strengthen the test or repair the code.', risk: 'Mutation covers the critical domains, not the whole fork.', adopter: 'M1, domains/places' }),
  item({ id: 'L08', issue: 'FAC-502', title: 'Requirements are tests', area: 'Testing', scope: 'critical requirements', stage: 'acceptance', trigger: PIPELINE, command: stageOf('acceptance'), onFailure: `${FIX} Changing a requirement needs a person.`, risk: 'A requirement that nobody wrote down has no test.', adopter: 'M1, domains/places' }),
  item({ id: 'L09', issue: 'FAC-503', title: 'Short rules', area: 'Agent judgment', scope: 'instruction files', stage: 'instructions', trigger: PIPELINE, command: stageOf('instructions'), onFailure: 'A person approves the corrected instructions.', risk: 'Short and linked does not mean that a client follows it.', adopter: 'M2, fresh-chat evaluations' }),
  item({ id: 'L10', issue: 'FAC-504', title: 'Strict types', area: 'Static analysis', scope: 'TypeScript in inferOS/', stage: 'types, strict-types', trigger: EDIT, command: stageOf('strict-types'), onFailure: FIX, risk: 'Types do not show that a value is right.', adopter: 'M1, every new module' }),
  item({ id: 'L11', issue: 'FAC-505', title: 'One pipeline', area: 'Feedback', scope: 'every stage', stage: 'all', trigger: EDIT, command: `${VERIFY} full`, onFailure: 'The change is not ready. A check that did not run is run again.', risk: 'Git hooks run nothing locally, so a person can push unchecked code.', adopter: 'M1 to M5, every pull request', open: [UNREAD_CI] }),
  item({ id: 'L12', issue: 'FAC-506', title: 'Retry limits', area: 'Agent judgment', scope: 'runs started with agent-task', stage: 'by hand', trigger: 'start of a bounded task', command: 'node inferOS/tooling/agent-task/cli.ts run', onFailure: 'The run stops with a handoff. Only a person adds budget.', risk: 'Work started without the runner has no enforced limit.', adopter: 'M2, fresh-chat evaluations' }),
]

export const FOLLOW_UPS: readonly Item[] = [
  item({ id: 'A1', issue: 'FAC-534', title: 'Human review of critical changes', area: 'Agent judgment', scope: 'protected and critical paths', stage: 'protected-files job', trigger: 'pull request', command: 'node inferOS/tooling/protected-files/cli.ts --base <commit>', onFailure: 'It waits for a person. Approval never waives a failed check.', risk: 'GitHub cannot tell an agent with the login of the maintainer from the maintainer.', adopter: 'M1, location access and retention', open: ['no decision by the maintainer on this candidate', 'neither client has been run with normal permissions on this candidate'] }),
  item({ id: 'A2', issue: 'FAC-535', title: 'The same duplicate verdict on every machine', area: 'Static analysis', scope: 'scores on different processors', stage: 'duplicates', trigger: EDIT, command: stageOf('duplicates'), onFailure: 'Compare both machines before trusting either.', risk: 'Two machines may disagree near the limit.', adopter: 'M1, every new module', open: ['scores differ between processors, see duplicates.md', 'one machine only, so nothing was compared here'] }),
  item({ id: 'A3', issue: 'FAC-540', title: 'Every critical domain is registered', area: 'Codebase design', scope: 'inferOS/domains/', stage: 'domain-coverage', trigger: EDIT, command: stageOf('domain-coverage'), onFailure: 'A person classifies the domain.', risk: 'The list shows that a domain is registered, not that its tests are good.', adopter: 'M1, domains/places' }),
  item({ id: 'A4', issue: 'FAC-538', title: 'Formatting, dead files and unused exports', area: 'Static analysis', scope: 'inferOS/', stage: 'none yet', trigger: 'none yet', command: 'none yet', onFailure: FIX, risk: 'Dead files and unused exports can build up unseen.', adopter: 'M1, every new module', elsewhere: 'a local proposal for fac-538', open: [NOT_BUILT] }),
  item({ id: 'A5', issue: 'FAC-539', title: 'Codemods for retired APIs', area: 'Codebase design', scope: 'one retired example function', stage: 'by hand, not in the pipeline', trigger: 'by hand', command: 'node inferOS/apps/api-migration/cli.ts check', onFailure: FIX, risk: 'No job runs it, so an old call can still be merged.', adopter: 'M3, templates', force: 'advisory' }),
  item({ id: 'A6', issue: 'FAC-541', title: 'Differential and golden tests', area: 'Testing', scope: 'draft stores', stage: 'tests', trigger: PIPELINE, command: stageOf('tests'), onFailure: 'Replay the smallest failing sequence, then repair.', risk: 'The stores may differ on a sequence that seed 1 does not reach.', adopter: 'M1, infra/places' }),
  item({ id: 'A7', issue: 'FAC-542', title: 'Feature map and browser journey', area: 'Testing', scope: 'one disposable draft screen', stage: 'by hand, not in the pipeline', trigger: 'by hand', command: 'see browser-journey.md', onFailure: FIX, risk: 'The Workshop itself is not driven. No job runs the journey.', adopter: 'M1, first real screen', force: 'advisory', open: ['Codex has not run the journey on this candidate', 'no person has reviewed the screenshots'] }),
  item({ id: 'A8', issue: 'FAC-536', title: 'Reproducible build and checks', area: 'Feedback', scope: 'clean checkouts', stage: 'none yet', trigger: 'none yet', command: 'none yet', onFailure: 'Find what differs before trusting either run.', risk: 'A build may depend on this machine.', adopter: 'M1 to M5, every release candidate', open: ['no command in this commit compares two clean builds'] }),
  item({ id: 'A9', issue: 'FAC-543', title: 'Runtime invariants and decision traces', area: 'Runtime', scope: 'draft saves', stage: 'invariants', trigger: PIPELINE, command: stageOf('invariants'), onFailure: 'The save is not kept. Repair the store.', risk: 'Only the rules that were written down are watched.', adopter: 'M1, place updates' }),
  item({ id: 'A10', issue: 'FAC-544', title: 'Deterministic replay', area: 'Runtime', scope: 'events, permission and failures', stage: 'tests, and by hand', trigger: PIPELINE, command: 'node inferOS/apps/draft-replay/cli.ts check', onFailure: 'Keep the failing recording as a regression.', risk: 'The recordings are made up, so a real failure may hold something they do not.', adopter: 'M2, fresh-chat evaluations' }),
  item({ id: 'A11', issue: 'FAC-545', title: 'Flags, canary and rollback', area: 'Runtime', scope: 'a local simulation', stage: 'by hand', trigger: 'by hand', command: `${ROLLOUT} canary healthy`, onFailure: 'Halt and roll back the simulation.', risk: 'Nothing was released, so no real rollback has been tried.', adopter: 'M5, or the first release', force: 'rehearsal' }),
  item({ id: 'A12', issue: 'FAC-537', title: 'Edit feedback time', area: 'Feedback', scope: 'both clients', stage: 'edit hook', trigger: 'every edit', command: 'node inferOS/apps/edit-demo/cli.ts one-file', onFailure: 'Look for the slow check. Product speed is P1 to P4.', risk: 'Slow checks may push people to skip them.', adopter: 'M1, every task', force: 'advisory', open: ['no time budget has been agreed', 'the client records scored here are made up'] }),
  item({ id: 'A13', issue: 'FAC-546', title: 'TLA+ model of approval and retry', area: 'Formal methods', scope: 'a bounded model, not the code', stage: 'tests (TypeScript model only)', trigger: 'by hand for TLC', command: 'see approval-model.md', onFailure: 'A person decides whether the model or the design is wrong.', risk: 'A model says nothing about code that differs from it.', adopter: 'M1, if the owner keeps it', force: 'experiment', open: ['TLC was not run on this candidate'] }),
  item({ id: 'A14', issue: 'FAC-547', title: 'Proof of one approval invariant', area: 'Formal methods', scope: 'one invariant under stated assumptions', stage: 'tests (TypeScript side only)', trigger: 'by hand for Z3 and Coq', command: 'see approval-model.md', onFailure: 'A person decides whether the assumption or the design is wrong.', risk: 'A proof holds only under its assumptions.', adopter: 'M1, if the owner keeps it', force: 'experiment', open: ['Z3 and Coq were not run on this candidate'] }),
  item({ id: 'A15', issue: 'FAC-548', title: 'Instructions and escalation in live clients', area: 'Agent judgment', scope: 'scripted trials; no live client', stage: 'by hand', trigger: 'when guidance or a client changes', command: `${EVALUATION} check`, onFailure: 'A person reads the transcript before changing the guidance.', risk: 'Nobody knows how often either client escalates wrongly.', adopter: 'M2 fresh-chat and M3 template evaluations', force: 'advisory', open: ['live trials need separate approval and have not been run', 'no token or cost data'] }),
]

const NOT_MEASURED = ['only operation counts can block; the other budgets are proposals', 'no baseline on matched, isolated hardware']

export const RESULTS: readonly Item[] = [
  item({ id: 'P1', issue: 'FAC-551', title: 'Save, retry and reload against a baseline', area: 'Performance', scope: 'draft operations', stage: 'by hand', trigger: 'reference machine', command: `${PERFORMANCE} check`, expected: 'blocking: operation counts and no errors. Times are proposals', onFailure: 'Repeat if the inputs did not match. Repair if they did.', risk: 'A slower save would not be noticed.', adopter: 'M1, place lookups', open: NOT_MEASURED }),
  item({ id: 'P2', issue: 'FAC-552', title: 'Load, concurrency and endurance', area: 'Performance', scope: 'one process, 2 tasks, seed 17', stage: 'by hand', trigger: 'scheduled, before a release', command: `${PERFORMANCE} load --seed 17 --tasks 2`, expected: 'one write per operation and no errors. Other limits are proposals', onFailure: 'Pause promotion, keep the seed, replay and repair.', risk: 'Behavior with several processes or for hours is unknown.', adopter: 'M4, or the first shared workload', open: [...NOT_MEASURED, 'no soak and no independent workers'] }),
  item({ id: 'P3', issue: 'FAC-553', title: 'Bundle size and rendering', area: 'Performance', scope: 'fork-owned screens', stage: 'none yet', trigger: 'pull request', command: 'none yet', expected: 'not agreed', onFailure: 'Repair the module, rebuild and repeat the journey.', risk: 'A larger bundle would not be noticed.', adopter: 'M1, first real screen', open: ['no budget has been agreed', 'no baseline', 'no measurement'] }),
  item({ id: 'P4', issue: 'FAC-554', title: 'Local model latency and memory', area: 'Performance', scope: 'a fake model; not coding clients', stage: 'by hand', trigger: 'reference machine', command: `${PERFORMANCE} model`, expected: 'no errors. Times and memory are proposals', onFailure: 'Unresolved without the runner. Repeat on matched hardware.', risk: 'Speed and memory of a product model are unknown.', adopter: 'M2, first product model', open: ['no model has been run', 'no model, runtime or reference machine has been chosen'] }),
  item({ id: 'S1', issue: 'FAC-555', title: 'Static security analysis', area: 'Security', scope: 'all tracked TypeScript and workflows', stage: 'none in this commit', trigger: 'pull request, push to main, weekly', command: 'none in this commit', expected: 'nothing new at severity 7.0 or above, report at most 8 days old', onFailure: 'Restore a missing report. Repair a new finding.', risk: 'A severe finding in this commit would not be known.', adopter: 'M1 to M5, every pull request', elsewhere: 'ffb1f1edb (fac-555), inferOS/tooling/static-analysis/', open: [NOT_BUILT, 'no CodeQL scan of this commit'] }),
  item({ id: 'S2', issue: 'FAC-556', title: 'Dependencies, SBOM and provenance', area: 'Security', scope: 'made-up packages and artifacts', stage: 'dependencies, and by hand', trigger: PIPELINE, command: 'node inferOS/apps/dependency-evidence/cli.ts walkthrough', expected: 'inventory, source, builder and artifact agree', onFailure: 'Hold promotion, review the inputs and rebuild.', risk: 'A real artifact cannot be traced to its source.', adopter: 'M1, first new library', open: ['no SBOM and no provenance of a real build'] }),
  item({ id: 'S3', issue: 'FAC-557', title: 'Authorization, revocation and isolation', area: 'Security', scope: 'draft D-17, operation op-42, two accounts', stage: 'acceptance, tests', trigger: PIPELINE, command: stageOf('acceptance'), expected: 'one write per operation, conflict for changed content, denied after revocation', onFailure: 'Repair the code. Changed access needs a person first.', risk: 'The accounts are made up. Workshop sign-in is not tested.', adopter: 'M1, place grants' }),
  item({ id: 'S4', issue: 'FAC-558', title: 'Schedules and expiring exceptions', area: 'Security', scope: 'a made-up schedule', stage: 'by hand', trigger: 'scheduled', command: 'node inferOS/apps/evidence-freshness/cli.ts timeline', expected: 'no stale run and no expired exception', onFailure: 'Rerun a stale check. Escalate an expired exception.', risk: 'A real check can go stale without notice.', adopter: 'M1 to M5, every exception', open: ['no schedule is active'] }),
]

export const ITEMS: readonly Item[] = [...LAW_ITEMS, ...FOLLOW_UPS, ...RESULTS]

/** The jobs that a maintainer has to require on main, as listed in verification.md. */
export const REQUIRED_JOBS = [
  'inferOS-workflow-11-one-pipeline',
  'inferOS-workflow-03-import-fences (imports)',
  'inferOS-workflow-03-import-fences (protected files)',
  'Lint',
  'Build and test',
] as const
