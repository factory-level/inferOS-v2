// The verification matrix of M0: for each law, what must pass and what must be caught.
// A case runs a command that the law's own issue documents. Nothing here decides whether code is good.

import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { putFile, replaceInFile } from '../shared/files.ts'
import { git } from '../verify/repository.ts'
import { SEEDS } from '../verify/seeds.ts'

export interface Case {
  id: string
  /** `good` must be accepted. `bad` must be caught. */
  kind: 'good' | 'bad'
  title: string
  command: readonly string[]
  exit: number
  /** Why a caught mistake may still exit with 0. */
  exitNote?: string
  /** Text the command itself must print, so a failure for another reason does not count. */
  shows: readonly string[]
  /** Makes the change under test in the clone. It is undone afterwards. */
  plant?: (root: string) => void
  env?: (root: string) => Record<string, string>
  input?: string
  /** The command must leave the checkout exactly as it found it. */
  keepsTree?: boolean
}

export interface Law {
  number: number
  rule: string
  issue: string
  cases: readonly Case[]
}

const TOOLING = 'inferOS/tooling'
const node = (script: string, ...args: string[]) => ['node', `${TOOLING}/${script}`, ...args]
const file = (path: string, text: string) => (root: string) => putFile(root, path, text)
const append = (path: string, text: string) => (root: string) => appendFileSync(join(root, path), text)

function runNode(root: string, script: string, ...args: string[]): void {
  const { status } = spawnSync(process.execPath, [script, ...args], { cwd: root })
  if (status !== 0) throw new Error(`could not prepare the case: ${script} gave exit ${status ?? 'by signal'}`)
}

/** A mistake that FAC-505 already keeps, so that this file does not repeat the code it changes. */
function seed(stage: string): (root: string) => void {
  const found = SEEDS.find((candidate) => candidate.stage === stage)
  if (found === undefined) throw new Error(`verify/seeds.ts has no mistake for ${stage}`)
  return found.plant
}

const replace = (path: string, from: string, to: string) => (root: string) => replaceInFile(root, path, from, to)

const edit = (path: string) => JSON.stringify({
  tool_input: { file_path: path, old_string: 'a', new_string: 'b' },
  hook_event_name: 'PreToolUse', tool_name: 'Edit',
})

/** `backoffDelayMs` from gatekeeper-google, with other names and another structure. */
const RESTRUCTURED_COPY = `const FIRST_WAIT = 500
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

/** The same shape as `backoffDelayMs`, for a different job. */
const LOOKALIKE = `const PAGE_ROWS = 50
const MOST_ROWS = 1_000

export function firstVisibleRow(page: number, anchor: string | null): number {
  if (anchor) {
    const row = parseInt(anchor, 10)
    if (!Number.isNaN(row)) return Math.max(row - PAGE_ROWS / 2, 0)
  }
  const last = Math.max(MOST_ROWS - PAGE_ROWS, 0)
  return Math.min(page * PAGE_ROWS, last)
}
`

const LIMIT_HELD = 'the demo passes when the limit held'

export const LAWS: readonly Law[] = [
  {
    number: 1, rule: 'inferOS-workflow-01-least-privilege', issue: 'FAC-495',
    cases: [
      {
        id: '1-settings', kind: 'good', title: "Both clients' settings carry every limit in the policy",
        command: node('agent-policy/check.ts'), exit: 0, shows: ['Agent policy: pass'],
      },
      {
        id: '1-allowed-edit', kind: 'good', title: 'The policy hook lets an agent edit fork code',
        command: node('agent-policy/hook.ts', 'claude'), input: edit('inferOS/libs/example.ts'), exit: 0, shows: [],
      },
      {
        id: '1-denied-edit', kind: 'bad', title: 'The policy hook denies an edit to a protected file',
        command: node('agent-policy/hook.ts', 'codex'), input: edit(`${TOOLING}/agent-policy/fixtures/protected.txt`),
        exit: 0, exitNote: 'the hook answers in JSON', shows: ['"permissionDecision":"deny","permissionDecisionReason":"[protected-edit]'],
      },
      {
        id: '1-missing-limit', kind: 'bad', title: 'One limit is dropped from the Claude Code settings',
        plant: replace('.claude/settings.json', '      "Edit(.github/**)",\n', ''),
        command: node('agent-policy/check.ts'), exit: 1, shows: ['Claude Code can edit .github/**'],
      },
    ],
  },
  {
    number: 2, rule: 'inferOS-workflow-02-no-duplicates', issue: 'FAC-496',
    cases: [
      {
        id: '2-unrelated', kind: 'good', title: 'A new helper that only looks similar',
        plant: file('inferOS/libs/planted-lookalike.ts', LOOKALIKE),
        command: node('duplicates/src/cli.ts', 'check', '--changed', 'HEAD'), exit: 0,
        shows: ['inferOS-workflow-02-no-duplicates: passed'],
      },
      {
        id: '2-renamed-copy', kind: 'bad', title: 'An existing function, renamed and restructured',
        plant: file('inferOS/libs/planted-copy.ts', RESTRUCTURED_COPY),
        command: node('duplicates/src/cli.ts', 'check', '--changed', 'HEAD'), exit: 1,
        shows: ['packages/gatekeeper-google/src/auth-retry.ts', 'backoffDelayMs', 'inferOS-workflow-02-no-duplicates: failed'],
      },
    ],
  },
  {
    number: 3, rule: 'inferOS-workflow-03-import-fences', issue: 'FAC-497',
    cases: [
      {
        id: '3-imports', kind: 'good', title: 'Every import in the repository is a supported one',
        command: node('import-fences/cli.ts'), exit: 0, shows: ['inferOS-workflow-03-import-fences: passed'],
      },
      {
        id: '3-relative', kind: 'bad', title: 'A domain imports infra by relative path',
        plant: file('inferOS/domains/planted.ts', "import '../infra/drafts/memory.ts'\n"),
        command: node('import-fences/cli.ts'), exit: 1,
        shows: ['inferOS/domains/planted.ts:1 layer-order', 'inferOS-workflow-03-import-fences: failed'],
      },
      {
        id: '3-alias', kind: 'bad', title: 'The same import through an alias',
        plant: (root) => {
          replace('inferOS/package.json', '"type": "module",', '"type": "module",\n  "imports": { "#infra/*": "./infra/*" },')(root)
          putFile(root, 'inferOS/domains/planted.ts', "import '#infra/drafts/memory.ts'\n")
        },
        command: node('import-fences/cli.ts'), exit: 1,
        shows: ['inferOS/domains/planted.ts:1 layer-order', 'inferOS-workflow-03-import-fences: failed'],
      },
      {
        id: '3-protected', kind: 'bad', title: 'A change to a CI workflow without approval',
        plant: append('.github/workflows/ci.yml', '# planted\n'),
        command: node('protected-files/cli.ts', '--base', 'HEAD'), exit: 1,
        shows: ['.github/workflows/ci.yml protected-checks', 'inferOS-workflow-03-import-fences: failed'],
      },
    ],
  },
  {
    number: 4, rule: 'inferOS-workflow-04-clean-tree', issue: 'FAC-498',
    cases: [
      {
        id: '4-start', kind: 'good', title: 'A task gets its own branch and folder from a recorded commit',
        command: node('task/task.ts', 'start', 'm0-start'), exit: 0, shows: ['Branch: m0-start', 'Base:'], keepsTree: true,
      },
      {
        id: '4-diff', kind: 'good', title: "Only the task's change shows against its recorded base",
        plant: (root) => {
          runNode(root, `${TOOLING}/task/task.ts`, 'start', 'm0-diff')
          putFile(`${root}-worktrees/m0-diff`, 'inferOS/libs/agent-change.ts', 'export const change = 1\n')
        },
        command: node('task/task.ts', 'diff', 'm0-diff', '--stat'), exit: 0,
        shows: ['inferOS/libs/agent-change.ts', '1 file changed'], keepsTree: true,
      },
      {
        id: '4-dirty', kind: 'bad', title: 'Starting beside staged, unstaged and untracked work',
        plant: (root) => {
          putFile(root, 'inferOS/libs/staged.ts', 'export const staged = 1\n')
          git(root, 'add', 'inferOS/libs/staged.ts')
          append('inferOS/README.md', 'unstaged\n')(root)
          putFile(root, 'inferOS/libs/untracked.ts', 'export const untracked = 1\n')
        },
        command: node('task/task.ts', 'start', 'm0-dirty'), exit: 1,
        shows: ['Refused.', 'inferOS/libs/staged.ts', 'inferOS/README.md', 'inferOS/libs/untracked.ts'], keepsTree: true,
      },
    ],
  },
  {
    number: 5, rule: 'inferOS-workflow-05-deep-interfaces', issue: 'FAC-499',
    cases: [
      {
        id: '5-two-callers', kind: 'good', title: 'An editor and an import use the same save operation',
        command: ['pnpm', '--filter', '@inferos/core', 'test:run', 'apps/draft-fixture/callers.test.ts'], exit: 0, shows: ['passed'],
      },
      {
        id: '5-entry-points', kind: 'good', title: 'Every caller uses the one entry point',
        command: node('deep-interfaces/check-entry-points.ts'), exit: 0,
        shows: ['inferOS-workflow-05-deep-interfaces:', ' 0 violations'],
      },
      {
        id: '5-contract', kind: 'good', title: 'The SQLite implementation keeps the whole contract',
        command: node('deep-interfaces/contract-cli.ts', 'sqlite'), exit: 0,
        shows: ['pass  a stale revision is refused and writes nothing'],
      },
      {
        id: '5-stale', kind: 'bad', title: 'An implementation that ignores a stale revision',
        command: node('deep-interfaces/contract-cli.ts', 'bad-ignores-revision'), exit: 1,
        shows: ['FAIL  a stale revision is refused and writes nothing'],
      },
      {
        id: '5-reaches-inside', kind: 'bad', title: "A caller that imports a domain's private steps",
        command: node('deep-interfaces/check-entry-points.ts', `${TOOLING}/deep-interfaces/fixtures/reaches-inside`), exit: 1,
        shows: ['[inferOS-workflow-05-deep-interfaces]'],
      },
    ],
  },
  {
    number: 6, rule: 'inferOS-workflow-06-regenerate', issue: 'FAC-500',
    cases: [
      {
        id: '6-regenerate', kind: 'good', title: 'After a spec fix, regenerating a second time changes nothing',
        plant: (root) => {
          replace('inferOS/apps/draft-form/draft-form.spec.json', '"label": "Title"', '"label": "Headline"')(root)
          runNode(root, `${TOOLING}/regenerate/cli.ts`)
        },
        command: node('regenerate/cli.ts'), exit: 0, shows: ['inferOS-workflow-06-regenerate:', ' 0 violations'], keepsTree: true,
      },
      {
        id: '6-hand-edit', kind: 'bad', title: 'A file rendered from a spec is edited by hand',
        plant: append('inferOS/apps/draft-form/generated/form-fields.ts', '// edited by hand\n'),
        command: node('regenerate/cli.ts', '--check'), exit: 1,
        shows: ['generated/form-fields.ts: does not match draft-form.spec.json', '[inferOS-workflow-06-regenerate]'],
      },
      {
        id: '6-recorded', kind: 'bad', title: 'Recorded model output is edited by hand',
        plant: append('inferOS/apps/draft-form/generated/suggest-title.ts', '// edited by hand\n'),
        command: node('regenerate/cli.ts', '--check'), exit: 1,
        shows: ['generated/suggest-title.ts: was edited after it was recorded', '[inferOS-workflow-06-regenerate]'],
      },
    ],
  },
  {
    number: 7, rule: 'inferOS-workflow-07-test-the-tests', issue: 'FAC-501',
    cases: [
      {
        id: '7-replay', kind: 'good', title: 'The saved property-test cases pass on both real stores',
        command: node('test-the-tests/cli.ts', 'replay'), exit: 0, shows: ['pass  memory:', 'pass  sqlite:'],
      },
      {
        id: '7-mutation', kind: 'good', title: 'The tests notice every change Stryker makes to the draft save',
        command: node('mutation-report/cli.ts'), exit: 0, shows: ['every change was noticed'],
      },
      {
        id: '7-comparison', kind: 'bad', title: 'One comparison in the draft save is changed',
        plant: seed('regressions'),
        command: node('test-the-tests/cli.ts', 'search', 'memory'), exit: 1,
        shows: ['smallest failing steps', '[inferOS-workflow-07-test-the-tests]'],
      },
      {
        id: '7-survivor', kind: 'bad', title: 'Weak tests that let a changed comparison through',
        command: node('mutation-report/cli.ts', 'tooling/mutation-report/fixtures/weak-tests/stryker.config.json'), exit: 1,
        shows: ['weak-tests/size.ts', 'inferOS-workflow-07-test-the-tests: the tests have gaps'],
      },
    ],
  },
  {
    number: 8, rule: 'inferOS-workflow-08-acceptance-tests', issue: 'FAC-502',
    cases: [
      {
        id: '8-one-effect', kind: 'good', title: 'A repeated save has one effect, and every other requirement holds',
        command: node('acceptance/cli.ts'), exit: 0, shows: ['pass  DRAFT-001 on sqlite', ', 0 violated'],
      },
      {
        id: '8-broken-retry', kind: 'bad', title: 'Retry handling is broken',
        command: node('acceptance/cli.ts', 'bad-forgets-key'), exit: 1,
        shows: ['FAIL  DRAFT-001 on bad-forgets-key', 'inferOS-workflow-08-acceptance-tests:'],
      },
      {
        id: '8-broken-permission', kind: 'bad', title: 'The permission check is broken',
        command: node('acceptance/cli.ts', 'bad-skips-permission'), exit: 1,
        shows: ['FAIL  DRAFT-004 on bad-skips-permission', 'inferOS-workflow-08-acceptance-tests:'],
      },
    ],
  },
  {
    number: 9, rule: 'inferOS-workflow-09-short-rules', issue: 'FAC-503',
    cases: [
      {
        id: '9-instructions', kind: 'good', title: 'The instruction files are short and every reference works',
        command: node('instructions/check.ts'), exit: 0, shows: ['Instructions: pass'],
      },
      {
        id: '9-broken-link', kind: 'bad', title: 'A reference in the guidance is broken',
        plant: replace('inferOS/AGENTS.md', 'docs/development.md#checks', 'docs/no-such-guide.md'),
        command: node('instructions/check.ts'), exit: 1, shows: ['broken-link: docs/no-such-guide.md', 'Instructions: FAIL'],
      },
    ],
  },
  {
    number: 10, rule: 'inferOS-workflow-10-strict-types', issue: 'FAC-504',
    cases: [
      {
        id: '10-types', kind: 'good', title: 'Fork code is strictly typed, with no escapes',
        command: node('strict-types/cli.ts'), exit: 0, shows: ['inferOS-workflow-10-strict-types: passed'],
      },
      {
        id: '10-valid-payload', kind: 'good', title: 'A valid external payload is accepted',
        command: node('m0-proof/try-boundary.ts', 'valid'), exit: 0, shows: ['accepted, 1 written'],
      },
      {
        id: '10-wrong-argument', kind: 'bad', title: 'A call with the wrong argument type',
        plant: file('inferOS/apps/planted.ts',
          "import { saveReminder } from '../infra/boundary-fixture/save-reminder.ts'\n\nsaveReminder('model-output', 42, { write() {} })\n"),
        command: ['pnpm', '--filter', '@inferos/core', 'exec', 'tsc'], exit: 1, shows: ['apps/planted.ts(3,30): error TS2345'],
      },
      {
        id: '10-any', kind: 'bad', title: 'An `any` type that would hide a mistake',
        plant: file('inferOS/libs/planted-any.ts', 'export const planted = (value: any): string => String(value)\n'),
        command: node('strict-types/cli.ts'), exit: 1, shows: ['inferOS/libs/planted-any.ts:1', 'inferOS-workflow-10-strict-types: failed'],
      },
      {
        id: '10-malformed', kind: 'bad', title: 'Malformed JSON from outside',
        command: node('m0-proof/try-boundary.ts', 'malformed'), exit: 1, shows: ['refused: not valid JSON, 0 written'],
      },
    ],
  },
  {
    number: 11, rule: 'inferOS-workflow-11-one-pipeline', issue: 'FAC-505',
    cases: [
      {
        id: '11-full', kind: 'good', title: 'The command CI runs passes here on clean code',
        command: node('verify/cli.ts', 'full', '--base', 'HEAD'), exit: 0, shows: ['inferOS checks: pass'],
      },
      {
        id: '11-violation', kind: 'bad', title: 'A type error blocks and is named',
        plant: file('inferOS/libs/planted-type.ts', "export const planted: number = 'text'\n"),
        command: node('verify/cli.ts', 'fast', '--base', 'HEAD'), exit: 1, shows: ['FAIL    types', 'inferOS checks: FAIL'],
      },
      {
        id: '11-unavailable', kind: 'bad', title: 'A check that cannot run is not a pass',
        env: (root) => ({ INFEROS_DUPLICATES_CACHE: join(root, '../empty-cache') }),
        command: node('verify/cli.ts', 'fast', '--base', 'HEAD'), exit: 2,
        shows: ['NOT RUN duplicates', 'inferOS checks: NOT RUN'],
      },
    ],
  },
  {
    // The demo starts fake clients.
    number: 12, rule: 'inferOS-workflow-12-retry-limits', issue: 'FAC-506',
    cases: [
      {
        id: '12-recovers', kind: 'good', title: 'A client that crashes once still finishes within its limits',
        command: node('agent-task/demo.ts', 'transient-failure'), exit: 0, shows: ['ok: 2 client launches in total', 'ok: exit code 0'],
      },
      {
        id: '12-stops', kind: 'bad', title: 'A client that is always wrong is stopped after 3 attempts',
        command: node('agent-task/demo.ts', 'permanent-failure'), exit: 0, exitNote: LIMIT_HELD,
        shows: ['ok: 3 client launches in total', 'ok: exit code 1'],
      },
      {
        id: '12-handoff', kind: 'bad', title: 'A stopped run leaves a bounded handoff with the errors and the change',
        command: node('agent-task/demo.ts', 'handoff'), exit: 0, exitNote: LIMIT_HELD, shows: ['PASS'],
      },
      {
        id: '12-restart', kind: 'bad', title: 'Restarting does not reset the limit',
        command: node('agent-task/demo.ts', 'restart'), exit: 0, exitNote: LIMIT_HELD,
        shows: ['ok: 2 client launches in total', 'ok: exit code 1'],
      },
    ],
  },
]
