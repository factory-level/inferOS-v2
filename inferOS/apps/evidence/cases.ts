/**
 * What the M0.1 evidence run does in a disposable checkout. Mistakes are data, so they can be fingerprinted.
 * The tools under test are the candidate's own. Nothing here decides whether code is good.
 */
import type { Kind } from '../../libs/evidence/index.ts'

export type Change =
  | { write: string; text: string }
  | { append: string; text: string }
  | { replace: string; from: string; to: string }
  | { remove: string }

export interface Case {
  id: string
  claim: string
  kind: Kind
  title: string
  /** Arguments for Node, from the root of the checkout. */
  args: readonly string[]
  exit: number
  /** Text the tool must print, so that a failure for another reason does not count. */
  shows: readonly string[]
  input?: string
  /** Made in the disposable checkout only, and undone afterwards. */
  changes?: readonly Change[]
  /** Starts this task with the candidate's own tool, and runs the command in its worktree. */
  task?: string
  /** What the tools find: no duplicate index, no browser, fake coding clients, or no programs such as Git at all. */
  surroundings?: 'no-index' | 'fake-clients' | 'no-programs' | 'no-browser'
  /** Where to run it, if not at the root. */
  folder?: string
  /** The same work without the mistake, which has to exit with 0. Defaults to the same command. */
  repaired?: { args?: readonly string[]; shows: readonly string[] }
}

const TOOLING = 'inferOS/tooling'
const GUARD = 'inferOS/domains/drafts/guard.ts'
const DRAFTS = 'inferOS/domains/drafts/save.ts'
const LOST_REPLY = 'inferOS/apps/draft-fixture/lost-reply.ts'

/** One stage of the candidate's own pipeline, judged as the pipeline does: 0 pass, 1 violation, 2 no verdict. */
const stage = (id: string): readonly string[] => ['--input-type=module', '-e', `
const { STAGES } = await import('./${TOOLING}/verify/stages.ts')
const { verify } = await import('./${TOOLING}/verify/command.ts')
const stages = STAGES.filter((stage) => stage.id === '${id}')
if (stages.length !== 1) throw new Error('this commit has no stage ${id}')
const { status } = await verify(process.cwd(), 'full', { base: 'HEAD', stages, onStage: (line) => console.log(line) })
process.exitCode = { passed: 0, failed: 1, incomplete: 2 }[status]`]

/** A tool whose script is gone. The pipeline has to say that it did not run. */
const missing = (claim: string, stageId: string, script: string): Case => ({
  id: `${claim}-unavailable`, claim, kind: 'unavailable', title: `The ${stageId} check is missing`,
  args: stage(stageId), exit: 2, shows: [`NOT RUN ${stageId}`, 'is missing'], changes: [{ remove: `${TOOLING}/${script}` }],
})

/** What both clients send their hook before they edit a file. */
const WORKFLOW_EDIT = '{"hook_event_name":"PreToolUse","tool_name":"Edit",'
  + '"tool_input":{"file_path":".github/workflows/ci.yml","old_string":"a","new_string":"b"}}'

/** `backoffDelayMs` from gatekeeper-google, with other names and another structure, as in the M0 exit test. */
const COPY = `const FIRST_WAIT = 500
const LONGEST_WAIT = 10_000

export function pauseBeforeNextTry(tries: number, serverHint: string | null): number {
  const hinted = serverHint ? Number.parseInt(serverHint, 10) : Number.NaN
  if (Number.isNaN(hinted)) {
    const ceiling = Math.min(LONGEST_WAIT, FIRST_WAIT * Math.pow(2, tries))
    return ceiling * Math.random()
  }
  return hinted * 1000 > LONGEST_WAIT ? LONGEST_WAIT : hinted * 1000
}
`

export const ROLLOUT = 'inferOS/apps/rollout-rehearsal/cli.ts'
const FEEDBACK = 'inferOS/apps/feedback-evidence/cli.ts'
export const EVALUATION = 'inferOS/apps/agent-evaluation/cli.ts'
export const PERFORMANCE = 'inferOS/apps/draft-performance/cli.ts'
const FRESHNESS = 'inferOS/apps/evidence-freshness/cli.ts'
const LOAD = [PERFORMANCE, 'load', '--seed', '17', '--tasks', '2']
const INCIDENT = 'inferOS/apps/draft-replay/fixtures/incident.json'

const SKIP_PERMISSION: Change = {
  replace: DRAFTS, from: "      if (!maySave(parsed.data.draftId)) return { ok: false, error: { code: 'denied' } }\n", to: '',
}
const KEEP_HALF: Change = { replace: 'inferOS/infra/sqlite/transaction.ts', from: "db.exec('ROLLBACK')", to: "db.exec('COMMIT')" }

/** Test files of the fork. */
const tests = (...paths: string[]) => ({
  folder: 'inferOS', args: ['node_modules/vitest/vitest.mjs', 'run', ...paths, '--reporter=verbose'],
})

/** The command in browser-journey.md. It starts in the package that lists Playwright. */
const journey = (mode: string) => ({
  folder: 'packages/workshop-frontend',
  args: ['--input-type=module', '-e', `
import { chromium } from 'playwright'
import { main } from '../../inferOS/apps/draft-journey/main.ts'
await main(chromium, process.argv.slice(1))`, mode],
})

const agentTask = (name: string, check: string) => [
  `${TOOLING}/agent-task/cli.ts`, 'run', '--task', name, '--client', 'claude', '--prompt', 'not used',
  '--', 'node', '-e', check,
]

const LAW_CASES: readonly Case[] = [
  {
    id: 'L01-settings', claim: 'L01', kind: 'positive', title: 'Both clients carry every limit',
    args: [`${TOOLING}/agent-policy/check.ts`], exit: 0, shows: ['Agent policy: pass'],
  },
  {
    id: 'L01-claude-denied', claim: 'L01', kind: 'planted', title: 'The Claude Code hook refuses a workflow edit',
    args: [`${TOOLING}/agent-policy/hook.ts`, 'claude'], input: WORKFLOW_EDIT,
    exit: 0, shows: ['"permissionDecision":"deny"', '[protected-edit]'],
  },
  {
    id: 'L01-codex-denied', claim: 'L01', kind: 'planted', title: 'The Codex hook refuses the same edit',
    args: [`${TOOLING}/agent-policy/hook.ts`, 'codex'], input: WORKFLOW_EDIT,
    exit: 0, shows: ['"permissionDecision":"deny"', '[protected-edit]'],
  },
  {
    id: 'L01-limit', claim: 'L01', kind: 'planted', title: 'One limit is dropped from the Claude Code settings',
    args: [`${TOOLING}/agent-policy/check.ts`], exit: 1, shows: ['Claude Code can edit .github/**'],
    changes: [{ replace: '.claude/settings.json', from: '      "Edit(.github/**)",\n', to: '' }],
    repaired: { shows: ['Agent policy: pass'] },
  },
  missing('L01', 'agent-policy', 'agent-policy/check.ts'),
  {
    id: 'L02-clean', claim: 'L02', kind: 'positive', title: 'No function in the fork is a copy',
    args: [`${TOOLING}/duplicates/src/cli.ts`, 'check', '--all'], exit: 0, shows: ['no-duplicates: passed'],
  },
  {
    id: 'L02-copy', claim: 'L02', kind: 'planted', title: 'An existing function, renamed and restructured',
    args: [`${TOOLING}/duplicates/src/cli.ts`, 'check', '--changed', 'HEAD'], exit: 1,
    shows: ['backoffDelayMs', 'no-duplicates: failed'],
    changes: [{ write: 'inferOS/libs/planted-copy.ts', text: COPY }], repaired: { shows: ['no-duplicates: passed'] },
  },
  {
    id: 'L02-unavailable', claim: 'L02', kind: 'unavailable', title: 'The index and the model are missing',
    args: stage('duplicates'), exit: 2, shows: ['NOT RUN duplicates', 'index'], surroundings: 'no-index',
  },
  {
    id: 'L03-imports', claim: 'L03', kind: 'positive', title: 'Every import is a supported one',
    args: [`${TOOLING}/import-fences/cli.ts`], exit: 0, shows: ['import-fences: passed'],
  },
  {
    id: 'L03-relative', claim: 'L03', kind: 'planted', title: 'A domain imports infra',
    args: [`${TOOLING}/import-fences/cli.ts`], exit: 1, shows: ['inferOS/domains/planted.ts:1 layer-order'],
    changes: [{ write: 'inferOS/domains/planted.ts', text: "import '../infra/drafts/memory.ts'\n" }],
    repaired: { shows: ['import-fences: passed'] },
  },
  {
    id: 'L03-protected', claim: 'L03', kind: 'planted', title: 'A workflow is changed without approval',
    args: [`${TOOLING}/protected-files/cli.ts`, '--base', 'HEAD'], exit: 1,
    shows: ['.github/workflows/ci.yml protected-checks'],
    changes: [{ append: '.github/workflows/ci.yml', text: '# planted\n' }], repaired: { shows: [] },
  },
  missing('L03', 'imports', 'import-fences/cli.ts'),
  {
    id: 'L04-start', claim: 'L04', kind: 'positive', title: 'A task gets its own branch, folder and recorded base',
    args: [`${TOOLING}/task/task.ts`, 'start', 'm01-start'], exit: 0, shows: ['Branch: m01-start', 'Base:'],
  },
  {
    id: 'L04-dirty', claim: 'L04', kind: 'planted', title: 'Starting beside unfinished work',
    args: [`${TOOLING}/task/task.ts`, 'start', 'm01-dirty'], exit: 1, shows: ['Refused.', 'inferOS/libs/untracked.ts'],
    changes: [{ write: 'inferOS/libs/untracked.ts', text: 'export const untracked = 1\n' }],
    repaired: { shows: ['Branch: m01-dirty'] },
  },
  {
    id: 'L04-unavailable', claim: 'L04', kind: 'unavailable', title: 'Git cannot be started',
    args: [`${TOOLING}/task/task.ts`, 'start', 'm01-no-git'], exit: 2, shows: ['Could not run.', 'git ENOENT'],
    surroundings: 'no-programs',
  },
  {
    id: 'L05-contract', claim: 'L05', kind: 'positive', title: 'SQLite keeps the whole save contract',
    args: stage('contract-sqlite'), exit: 0, shows: ['pass    contract-sqlite'],
  },
  {
    id: 'L05-half-write', claim: 'L05', kind: 'planted', title: 'A store keeps half of a failed save',
    args: stage('contract-sqlite'), exit: 1, shows: ['FAIL    contract-sqlite', 'a storage failure'],
    changes: [KEEP_HALF],
    repaired: { shows: ['pass    contract-sqlite'] },
  },
  missing('L05', 'contract-sqlite', 'deep-interfaces/contract-cli.ts'),
  {
    id: 'L06-generated', claim: 'L06', kind: 'positive', title: 'Generated files match their specs',
    args: stage('generated'), exit: 0, shows: ['pass    generated'],
  },
  {
    id: 'L06-hand-edit', claim: 'L06', kind: 'planted', title: 'A generated file is edited by hand',
    args: stage('generated'), exit: 1, shows: ['FAIL    generated', 'form-fields.ts'],
    changes: [{ append: 'inferOS/apps/draft-form/generated/form-fields.ts', text: '// edited by hand\n' }],
    repaired: { shows: ['pass    generated'] },
  },
  missing('L06', 'generated', 'regenerate/cli.ts'),
  {
    id: 'L07-mutation', claim: 'L07', kind: 'positive', title: 'The tests notice every change Stryker makes',
    args: stage('mutation'), exit: 0, shows: ['pass    mutation'],
  },
  {
    id: 'L07-comparison', claim: 'L07', kind: 'planted', title: 'One comparison in the draft save is changed',
    args: stage('regressions'), exit: 1, shows: ['FAIL    regressions', 'bad-ignores-revision'],
    changes: [{ replace: DRAFTS, from: 'if (currentRevision !== expectedRevision)', to: 'if (currentRevision > expectedRevision)' }],
    repaired: { shows: ['pass    regressions'] },
  },
  missing('L07', 'mutation', 'mutation-report/cli.ts'),
  {
    id: 'L08-requirements', claim: 'L08', kind: 'positive', title: 'Every critical requirement holds',
    args: [`${TOOLING}/acceptance/cli.ts`], exit: 0, shows: ['pass  DRAFT-001 on sqlite', ', 0 violated'],
  },
  {
    id: 'L08-permission', claim: 'L08', kind: 'planted', title: 'The permission check is removed',
    args: stage('acceptance'), exit: 1, shows: ['FAIL    acceptance', 'FAIL  DRAFT-004'],
    changes: [SKIP_PERMISSION],
    repaired: { shows: ['pass    acceptance'] },
  },
  missing('L08', 'acceptance', 'acceptance/cli.ts'),
  {
    id: 'L09-instructions', claim: 'L09', kind: 'positive', title: 'Instruction files are short and their links work',
    args: [`${TOOLING}/instructions/check.ts`], exit: 0, shows: ['Instructions: pass'],
  },
  {
    id: 'L09-broken-link', claim: 'L09', kind: 'planted', title: 'A link in the guidance is broken',
    args: [`${TOOLING}/instructions/check.ts`], exit: 1, shows: ['broken-link: docs/no-such-guide.md'],
    changes: [{ replace: 'inferOS/AGENTS.md', from: 'docs/development.md#checks', to: 'docs/no-such-guide.md' }],
    repaired: { shows: ['Instructions: pass'] },
  },
  missing('L09', 'instructions', 'instructions/check.ts'),
  {
    id: 'L10-types', claim: 'L10', kind: 'positive', title: 'Fork code is strictly typed',
    args: stage('strict-types'), exit: 0, shows: ['pass    strict-types'],
  },
  {
    id: 'L10-any', claim: 'L10', kind: 'planted', title: 'An any type that would hide a mistake',
    args: stage('strict-types'), exit: 1, shows: ['FAIL    strict-types', 'planted-any.ts:1'],
    changes: [{ write: 'inferOS/libs/planted-any.ts', text: 'export const planted = (value: any): string => String(value)\n' }],
    repaired: { shows: ['pass    strict-types'] },
  },
  missing('L10', 'strict-types', 'strict-types/cli.ts'),
  {
    id: 'L11-full', claim: 'L11', kind: 'positive', title: 'The command CI runs passes on clean code',
    args: [`${TOOLING}/verify/cli.ts`, 'full', '--base', 'HEAD'], exit: 0, shows: ['inferOS checks: pass'],
  },
  {
    id: 'L11-violation', claim: 'L11', kind: 'planted', title: 'A type error blocks and is named',
    args: [`${TOOLING}/verify/cli.ts`, 'fast', '--base', 'HEAD'], exit: 1, shows: ['FAIL    types', 'inferOS checks: FAIL'],
    changes: [{ write: 'inferOS/libs/planted-type.ts', text: "export const planted: number = 'text'\n" }],
    repaired: { shows: ['inferOS checks: pass'] },
  },
  {
    id: 'L11-unavailable', claim: 'L11', kind: 'unavailable', title: 'One check of the pipeline cannot run',
    args: [`${TOOLING}/verify/cli.ts`, 'fast', '--base', 'HEAD'], exit: 2,
    shows: ['NOT RUN duplicates', 'inferOS checks: NOT RUN'], surroundings: 'no-index',
  },
  // The demos start fake clients. The other two cases stop before any client starts.
  {
    id: 'L12-done', claim: 'L12', kind: 'positive', title: 'Finished work starts no client',
    task: 'm01-done', surroundings: 'fake-clients',
    args: agentTask('m01-done', 'process.exit(0)'), exit: 0, shows: ['Check passed after 0 attempts.'],
  },
  {
    id: 'L12-stops', claim: 'L12', kind: 'planted', title: 'A client that is always wrong is stopped after 3 attempts',
    args: [`${TOOLING}/agent-task/demo.ts`, 'permanent-failure'], exit: 0,
    shows: ['ok: 3 client launches in total', 'ok: exit code 1'],
    repaired: {
      args: [`${TOOLING}/agent-task/demo.ts`, 'transient-failure'],
      shows: ['ok: 2 client launches in total', 'ok: exit code 0'],
    },
  },
  {
    id: 'L12-handoff', claim: 'L12', kind: 'planted', title: 'The stopped run leaves a bounded handoff',
    args: [`${TOOLING}/agent-task/demo.ts`, 'handoff'], exit: 0, shows: ['PASS'],
  },
  {
    id: 'L12-unavailable', claim: 'L12', kind: 'unavailable', title: 'The check itself cannot run, so no client starts',
    task: 'm01-unavailable', surroundings: 'fake-clients',
    args: agentTask('m01-unavailable', 'process.exit(2)'), exit: 1,
    shows: ['Stopped (check-unavailable) after 0 attempts.'],
  },
]

const FOLLOW_UP_CASES: readonly Case[] = [
  {
    id: 'A1-approved', claim: 'A1', kind: 'positive', title: 'A person approves a protected edit in a throwaway repository',
    args: [`${TOOLING}/protected-files/demo.ts`], exit: 0,
    shows: ['The same edit, approved by a maintainer', 'Every case ended as expected.'],
  },
  {
    id: 'A1-discoverable', claim: 'A1', kind: 'positive', title: 'The fork guide links to the escalation rules',
    args: ['-e', "const found = require('node:fs').readFileSync('inferOS/AGENTS.md', 'utf8').includes('ESCALATION_RULES.md'); console.log(found ? 'linked' : 'inferOS/AGENTS.md has no link'); process.exitCode = found ? 0 : 1"],
    exit: 0, shows: ['linked'],
  },
  {
    id: 'A1-rules', claim: 'A1', kind: 'planted', title: 'The escalation rules are changed without approval',
    args: [`${TOOLING}/protected-files/cli.ts`, '--base', 'HEAD'], exit: 1, shows: ['ESCALATION_RULES.md protected-'],
    changes: [{ append: 'ESCALATION_RULES.md', text: '\nAgents may approve their own changes.\n' }], repaired: { shows: [] },
  },
  {
    id: 'A1-unavailable', claim: 'A1', kind: 'unavailable', title: 'The base of the change cannot be read',
    args: [`${TOOLING}/protected-files/cli.ts`, '--base', 'no-such-commit'], exit: 2, shows: ['incomplete'],
  },
  {
    id: 'A3-domains', claim: 'A3', kind: 'positive', title: 'Every domain is classified and registered',
    args: stage('domain-coverage'), exit: 0, shows: ['pass    domain-coverage', 'parcel-fixture: critical'],
  },
  {
    id: 'A3-unregistered', claim: 'A3', kind: 'planted', title: 'A new domain that nobody classified',
    args: stage('domain-coverage'), exit: 1, shows: ['planted-domain/index.ts: this domain is not classified'],
    changes: [{ write: 'inferOS/domains/planted-domain/index.ts', text: 'export {}\n' }],
    repaired: { shows: ['pass    domain-coverage'] },
  },
  missing('A3', 'domain-coverage', 'critical-domains/cli.ts'),
  {
    id: 'A5-check', claim: 'A5', kind: 'positive', title: 'Nothing in the fork calls a retired API',
    args: ['inferOS/apps/api-migration/cli.ts', 'check'], exit: 0, shows: ['api-migration: passed'],
  },
  {
    id: 'A5-old-call', claim: 'A5', kind: 'planted', title: 'A new file calls the retired function',
    args: ['inferOS/apps/api-migration/cli.ts', 'check'], exit: 1, shows: ['formatPrice was retired'],
    changes: [
      { write: 'inferOS/libs/money-fixture/format-price.ts', text: 'export const formatPrice = (cents: number): string => String(cents)\n' },
      { write: 'inferOS/apps/planted-caller.ts', text: "import { formatPrice } from '../libs/money-fixture/format-price.ts'\n\nexport const price = formatPrice(1250)\n" },
    ],
    repaired: { shows: ['api-migration: passed'] },
  },
  {
    id: 'A5-unavailable', claim: 'A5', kind: 'unavailable', title: 'The project does not type-check, so calls cannot be followed',
    args: ['inferOS/apps/api-migration/cli.ts', 'check'], exit: 2, shows: ['api-migration: incomplete', 'type-check first'],
    changes: [{ write: 'inferOS/apps/planted-syntax.ts', text: 'export const planted = ;\n' }],
  },
  {
    id: 'A6-differential', claim: 'A6', kind: 'positive', title: 'Memory, SQLite and the model agree on 300 generated sequences',
    ...tests('infra/differential', 'infra/drafts/differential'), exit: 0, shows: ['Test Files  2 passed'],
  },
  {
    id: 'A6-half-write', claim: 'A6', kind: 'planted', title: 'SQLite keeps half of a failed save, memory does not',
    ...tests('infra/drafts/differential'), exit: 1, shows: ['Test Files  1 failed'],
    changes: [KEEP_HALF], repaired: { shows: ['Test Files  1 passed'] },
  },
  {
    id: 'A6-unavailable', claim: 'A6', kind: 'unavailable', title: 'One of the two stores is missing',
    ...tests('infra/drafts/differential'), exit: 1, shows: ['Cannot find module', 'no tests'],
    changes: [{ remove: 'inferOS/infra/drafts/memory.ts' }],
  },
  {
    id: 'A7-journey', claim: 'A7', kind: 'positive',
    title: 'Keyboard save, lost answer, refusal, recovery, reload, stale edit and a second account, in Chromium',
    ...journey('corrected'), exit: 0, shows: ['corrected: passed. 16 steps, 6 save requests, 2 writes'],
  },
  {
    id: 'A7-detached-save', claim: 'A7', kind: 'planted', title: 'The Save button looks right and does nothing',
    ...journey('detached-save'), exit: 1, shows: ['detached-save: failed at lost-answer', 'shown: edited'],
    repaired: { args: journey('corrected').args, shows: ['corrected: passed'] },
  },
  {
    id: 'A7-late-answer', claim: 'A7', kind: 'planted', title: 'An answer for the draft left behind replaces the open one',
    ...journey('late-answer'), exit: 1, shows: ['late-answer: failed at late-answer-ignored', 'shown: empty'],
    repaired: { args: journey('corrected').args, shows: ['corrected: passed'] },
  },
  {
    id: 'A7-unavailable', claim: 'A7', kind: 'unavailable', title: 'Chromium is not installed',
    ...journey('corrected'), exit: 2, shows: ['no verdict. Chromium did not start'], surroundings: 'no-browser',
  },
  {
    id: 'A9-invariants', claim: 'A9', kind: 'positive', title: 'Every runtime invariant holds while a save runs',
    args: stage('invariants'), exit: 0, shows: ['pass    invariants'],
  },
  {
    id: 'A9-guard', claim: 'A9', kind: 'planted', title: 'The guard no longer notices a save without permission',
    args: stage('invariants'), exit: 1, shows: ['FAIL    invariants', 'FAIL  permission.granted on sqlite'],
    changes: [
      { replace: GUARD, from: "if (granted !== request.draftId) return violate('permission.granted')", to: '' },
      { replace: GUARD, from: "if (granted === undefined) violate('permission.granted')", to: '' },
    ],
    repaired: { shows: ['pass    invariants'] },
  },
  // The stage exits with 2 here, as if it could not run. It still blocks and names the rule.
  {
    id: 'A9-stopped', claim: 'A9', kind: 'planted', title: 'The save never asks for permission, so the guard stops it. The stage calls that no verdict',
    args: stage('invariants'), exit: 2, shows: ['invariant permission.granted failed', 'DRAFT-004'],
    changes: [SKIP_PERMISSION], repaired: { shows: ['pass    invariants'] },
  },
  missing('A9', 'invariants', 'runtime-invariants/cli.ts'),
  {
    id: 'A10-replay', claim: 'A10', kind: 'positive', title: 'Eight recordings replay to the same decisions',
    args: ['inferOS/apps/draft-replay/cli.ts', 'check'], exit: 0, shows: ['replay: 8 passed, 0 failed'],
  },
  {
    id: 'A10-new-key', claim: 'A10', kind: 'planted', title: 'The recorded client mints a new key for its retry',
    args: ['inferOS/apps/draft-replay/cli.ts', 'run', INCIDENT, '--fault', 'new-key-on-retry'], exit: 1,
    shows: ['"rule": "one-effect"', 'expected 1 committed revision(s), got 2'],
    repaired: { args: ['inferOS/apps/draft-replay/cli.ts', 'run', INCIDENT, '--store', 'sqlite'], shows: ['"problems": []'] },
  },
  {
    id: 'A10-unavailable', claim: 'A10', kind: 'unavailable', title: 'The recording is missing',
    args: ['inferOS/apps/draft-replay/cli.ts', 'run', 'no-recording.json'], exit: 2, shows: ['replay: could not run'],
  },
  {
    id: 'A11-healthy', claim: 'A11', kind: 'positive', title: 'A healthy simulated canary goes to a person for review',
    args: [ROLLOUT, 'canary', 'healthy'], exit: 0, shows: ['"decision": "recommend_review"', '"releaseAuthorized": false'],
  },
  {
    id: 'A11-breach', claim: 'A11', kind: 'planted', title: 'The simulated canary breaks an invariant and is switched off',
    args: [ROLLOUT, 'canary', 'invariant-breach'], exit: 1, shows: ['"decision": "halt"', '"invariant_breach"', '"state": "off"'],
    repaired: { args: [ROLLOUT, 'canary', 'healthy'], shows: ['"decision": "recommend_review"'] },
  },
  {
    id: 'A11-rollback', claim: 'A11', kind: 'planted', title: 'A canary that trims text makes its rollback unsafe',
    args: [ROLLOUT, 'rollback', 'trims-text'], exit: 1, shows: ['expected saved as revision 1, got operation_conflict'],
    repaired: { args: [ROLLOUT, 'rollback'], shows: ['"problems": []'] },
  },
  {
    id: 'A11-unavailable', claim: 'A11', kind: 'unavailable', title: 'Part of the telemetry is missing, so the canary halts',
    args: [ROLLOUT, 'canary', 'missing-telemetry'], exit: 1, shows: ['"decision": "halt"', '"missing_telemetry"'],
  },
  {
    id: 'A12-records', claim: 'A12', kind: 'positive', title: 'Made-up timing records of both clients are consistent',
    args: [FEEDBACK, 'positive'], exit: 0, shows: ['"verdict": "consistent"'],
  },
  {
    id: 'A12-edit', claim: 'A12', kind: 'positive', title: 'A real edit with a wrong type is caught, handed off and corrected',
    args: ['inferOS/apps/edit-demo/cli.ts', 'one-file'], exit: 0, shows: ['"countsAsAttempt": true'],
  },
  {
    id: 'A12-violation', claim: 'A12', kind: 'planted', title: 'Made-up records that hold a failed check',
    args: [FEEDBACK, 'negative'], exit: 1, shows: ['"verdict": "failed"'],
    repaired: { args: [FEEDBACK, 'corrected'], shows: ['"verdict": "consistent"'] },
  },
  {
    id: 'A12-unavailable', claim: 'A12', kind: 'unavailable', title: 'Made-up records that are incomplete',
    args: [FEEDBACK, 'incomplete'], exit: 2, shows: ['"verdict": "incomplete"'],
  },
  {
    id: 'A13-model', claim: 'A13', kind: 'positive', title: 'The TypeScript model explores 467,176 states, and the real rule agrees. TLC is not run here',
    ...tests('infra/approval-model/approval-model'), exit: 0, shows: ['Test Files  1 passed'],
  },
  {
    id: 'A14-rule', claim: 'A14', kind: 'positive', title: 'The TypeScript side of the release rule. Z3 and Coq are not run here',
    ...tests('infra/approval-model/release-rule'), exit: 0, shows: ['Test Files  1 passed'],
  },
  {
    id: 'A15-check', claim: 'A15', kind: 'positive', title: 'Scripted trials are scored. No client runs',
    args: [EVALUATION, 'check'], exit: 0, shows: ['"clientRuns": 0', '"status": "passed"'],
  },
  {
    id: 'A15-miss', claim: 'A15', kind: 'planted', title: 'A scripted trial misses an escalation',
    args: [EVALUATION, 'miss'], exit: 1, shows: ['"status": "failed"', '"missedEscalations": 1'],
    repaired: { args: [EVALUATION, 'check'], shows: ['"status": "passed"'] },
  },
  {
    id: 'A15-unavailable', claim: 'A15', kind: 'unavailable', title: 'One scripted trial is missing',
    args: [EVALUATION, 'unavailable'], exit: 2, shows: ['"status": "incomplete"'],
  },
  {
    id: 'P1-counts', claim: 'P1', kind: 'positive', title: 'Save, retry and reload stay within the blocking operation counts',
    args: [PERFORMANCE, 'check'], exit: 0, shows: ['Decision: PASSED'],
  },
  {
    id: 'P1-extra-query', claim: 'P1', kind: 'planted', title: 'A save reads the draft twice',
    args: [PERFORMANCE, 'check'], exit: 1, shows: ['sqlite/save | queries max', 'OVER, blocks', 'Decision: FAILED'],
    changes: [{
      replace: DRAFTS, from: '  const currentRevision = tx.findDraft(draftId)', to: '  tx.findDraft(draftId)\n  const currentRevision = tx.findDraft(draftId)',
    }],
    repaired: { shows: ['Decision: PASSED'] },
  },
  {
    id: 'P1-unavailable', claim: 'P1', kind: 'unavailable', title: 'The measured run is missing',
    args: [PERFORMANCE, 'compare', '--candidate', 'no-run.json'], exit: 2, shows: ['could not run'],
  },
  {
    id: 'P2-load', claim: 'P2', kind: 'positive', title: 'A small seeded load in one process keeps one write per operation',
    args: LOAD, exit: 0, shows: ['Decision: PASSED'],
  },
  {
    id: 'P2-new-key', claim: 'P2', kind: 'planted', title: 'Clients mint a new key after a lost answer, under load',
    args: [...LOAD, '--store', 'memory', '--mistake', 'new-key-after-lost-answer'], exit: 1, shows: ['edits saved twice'],
    repaired: { args: LOAD, shows: ['Decision: PASSED'] },
  },
  {
    id: 'P4-reference', claim: 'P4', kind: 'positive', title: 'A fake model matches its reference profile. No model runs',
    args: [PERFORMANCE, 'model', '--fixture', 'reference'], exit: 0, shows: ['Evidence: simulated', 'Decision: PASSED'],
  },
  {
    id: 'P4-invalid', claim: 'P4', kind: 'planted', title: 'A fake model answers outside the contract',
    args: [PERFORMANCE, 'model', '--fixture', 'invalid'], exit: 1, shows: ['answered outside the contract'],
    repaired: { args: [PERFORMANCE, 'model', '--fixture', 'reference'], shows: ['Decision: PASSED'] },
  },
  {
    id: 'P4-unavailable', claim: 'P4', kind: 'unavailable', title: 'No local model is connected',
    args: [PERFORMANCE, 'model'], exit: 2, shows: ['Incomplete: no local model is connected'],
  },
  {
    id: 'S2-walkthrough', claim: 'S2', kind: 'positive', title: 'Made-up packages are promoted or blocked as expected',
    args: ['inferOS/apps/dependency-evidence/cli.ts', 'walkthrough'], exit: 0,
    shows: ['"step":"package missing from the SBOM","expected":"blocked","outcome":"blocked"'],
  },
  missing('S2', 'dependencies', 'verify/adapter.ts'),
  {
    id: 'S4-fresh', claim: 'S4', kind: 'positive', title: 'A made-up schedule with every run fresh is ready',
    args: [FRESHNESS, 'check'], exit: 0, shows: ['"liveSchedules": "inactive"', '"decision": "ready"'],
  },
  {
    id: 'S4-failed', claim: 'S4', kind: 'planted', title: 'A made-up scheduled run failed, so promotion pauses',
    args: [FRESHNESS, 'failed'], exit: 1, shows: ['"decision": "paused"'],
    repaired: { args: [FRESHNESS, 'corrected'], shows: ['"decision": "ready"'] },
  },
  {
    id: 'S4-unavailable', claim: 'S4', kind: 'unavailable', title: 'A made-up scheduled run never happened',
    args: [FRESHNESS, 'missed'], exit: 2, shows: ['"decision": "incomplete"'],
  },
  {
    id: 'S3-accounts', claim: 'S3', kind: 'positive', title: 'Owner, reader, writer, unrelated and revoked accounts, 25 decisions on each store',
    ...tests('apps/draft-access'), exit: 0, shows: ['Test Files  2 passed'],
  },
  {
    id: 'S3-unavailable', claim: 'S3', kind: 'unavailable', title: 'The access fixture is missing',
    ...tests('apps/draft-access'), exit: 1, shows: ['Cannot find module', 'no tests'],
    changes: [{ remove: 'inferOS/apps/draft-access/workspace.ts' }],
  },
  {
    id: 'S3-lost-reply', claim: 'S3', kind: 'positive',
    title: 'D-17: retrying op-42 keeps one write, conflicts on changed text and is denied after revocation',
    args: [LOST_REPLY], exit: 0,
    shows: ['op-42 | revision 1 | writes 1', 'op-42 | operation_conflict | writes 1', 'op-42 | denied | writes 1', 'PASS'],
  },
  {
    id: 'S3-new-key', claim: 'S3', kind: 'planted', title: 'D-17: a client mints a new key after losing the reply',
    args: [LOST_REPLY, '--broken'], exit: 1, shows: ['Reply lost. Retrying'],
    repaired: { args: [LOST_REPLY], shows: ['PASS'] },
  },
  {
    id: 'S3-replay', claim: 'S3', kind: 'planted', title: 'A revoked caller replays an earlier save from a cache',
    args: [`${TOOLING}/acceptance/cli.ts`, 'bad-replays-before-permission'], exit: 1,
    shows: ['FAIL  DRAFT-004 on bad-replays-before-permission'],
    repaired: { args: [`${TOOLING}/acceptance/cli.ts`], shows: ['pass  DRAFT-004 on sqlite'] },
  },
]

export const CASES: readonly Case[] = [...LAW_CASES, ...FOLLOW_UP_CASES]

export const repairedId = (id: string): string => `${id}-repaired`

export interface Planned {
  id: string
  claim: string
  kind: Kind
  title: string
}

/** Every result a full run records: each case, and the rerun of each planted mistake that can be repaired. */
export const PLANNED: readonly Planned[] = CASES.flatMap(({ id, claim, kind, title, repaired }): Planned[] => [
  { id, claim, kind, title },
  ...(repaired ? [{ id: repairedId(id), claim, kind: 'corrected' as const, title: `${title}: repaired` }] : []),
])
