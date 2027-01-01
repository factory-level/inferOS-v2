// Every check the pipeline requires. Removing or loosening an entry needs human review.
// Law 03's protected-file check is not here: a person's approval decides it, and CI has to judge with
// the base commit's copy, so inferOS-workflow-03-import-fences.yml runs it on its own.

/** `fast` stages run after each edit. All stages run in CI. */
export type StageSet = 'fast' | 'full'

/** What a command may need to know about the run. */
export interface StageContext {
  set: StageSet
  /** The commit that changes are measured from. */
  base: string
}

/**
 * The command is a Node script and its arguments, from the repository root. It exits 0 for a pass, 1 for
 * a violation and 2 when it could not run.
 */
export interface Stage {
  id: string
  /** The law it enforces, by its number in inferOS/README.md. */
  law: string
  set: StageSet
  command: (context: StageContext) => [script: string, ...args: string[]]
  timeoutSeconds: number
}

const TOOLING = 'inferOS/tooling'

/** A change this large is rare. More than that means the index is missing, which takes over an hour to build. */
const MAX_NEW_FUNCTIONS = '1000'

const adapter = (name: string): Stage['command'] =>
  ({ base }) => [`${TOOLING}/verify/adapter.ts`, name, base]

export const STAGES: readonly Stage[] = [
  // After every edit
  { id: 'types', law: '10-strict-types', set: 'fast', timeoutSeconds: 60, command: adapter('types') },
  {
    id: 'strict-types', law: '10-strict-types', set: 'fast', timeoutSeconds: 60,
    command: () => [`${TOOLING}/strict-types/cli.ts`],
  },
  {
    id: 'entry-points', law: '05-deep-interfaces', set: 'fast', timeoutSeconds: 30,
    command: () => [`${TOOLING}/deep-interfaces/check-entry-points.ts`],
  },
  {
    id: 'domain-coverage', law: '08-acceptance-tests', set: 'fast', timeoutSeconds: 30,
    command: () => [`${TOOLING}/critical-domains/cli.ts`],
  },
  {
    id: 'duplicates', law: '02-no-duplicates', set: 'fast', timeoutSeconds: 1200,
    command: ({ set, base }) => [
      `${TOOLING}/duplicates/src/cli.ts`, 'check',
      ...(set === 'full' ? ['--all', '--max-new', MAX_NEW_FUNCTIONS] : ['--changed', base]),
    ],
  },
  {
    id: 'imports', law: '03-import-fences', set: 'fast', timeoutSeconds: 60,
    command: () => [`${TOOLING}/import-fences/cli.ts`],
  },

  // Before merge
  { id: 'lint', law: '11-one-pipeline', set: 'full', timeoutSeconds: 120, command: adapter('lint') },
  { id: 'tests', law: '11-one-pipeline', set: 'full', timeoutSeconds: 600, command: adapter('tests') },
  {
    id: 'contract-memory', law: '05-deep-interfaces', set: 'full', timeoutSeconds: 60,
    command: () => [`${TOOLING}/deep-interfaces/contract-cli.ts`, 'memory'],
  },
  {
    id: 'contract-sqlite', law: '05-deep-interfaces', set: 'full', timeoutSeconds: 60,
    command: () => [`${TOOLING}/deep-interfaces/contract-cli.ts`, 'sqlite'],
  },
  {
    id: 'domain-contracts', law: '05-deep-interfaces', set: 'full', timeoutSeconds: 60,
    command: () => [`${TOOLING}/deep-interfaces/contract-cli.ts`, '--all'],
  },
  {
    id: 'invariants', law: '05-deep-interfaces', set: 'full', timeoutSeconds: 60,
    command: () => [`${TOOLING}/runtime-invariants/cli.ts`],
  },
  {
    id: 'generated', law: '06-regenerate', set: 'full', timeoutSeconds: 60,
    command: () => [`${TOOLING}/regenerate/cli.ts`, '--check'],
  },
  {
    id: 'regressions', law: '07-test-the-tests', set: 'full', timeoutSeconds: 60,
    command: () => [`${TOOLING}/test-the-tests/cli.ts`, 'replay'],
  },
  {
    id: 'mutation', law: '07-test-the-tests', set: 'full', timeoutSeconds: 600,
    command: () => [`${TOOLING}/mutation-report/cli.ts`],
  },
  {
    id: 'acceptance', law: '08-acceptance-tests', set: 'full', timeoutSeconds: 60,
    command: () => [`${TOOLING}/acceptance/cli.ts`],
  },
  {
    id: 'instructions', law: '09-short-rules', set: 'full', timeoutSeconds: 30,
    command: () => [`${TOOLING}/instructions/check.ts`],
  },
  {
    id: 'client-files', law: '01-least-privilege', set: 'full', timeoutSeconds: 60,
    command: () => [`${TOOLING}/check-client-files.ts`],
  },
  {
    id: 'agent-policy', law: '01-least-privilege', set: 'full', timeoutSeconds: 30,
    command: () => [`${TOOLING}/agent-policy/check.ts`],
  },
  { id: 'dependencies', law: '11-one-pipeline', set: 'full', timeoutSeconds: 120, command: adapter('dependencies') },
  { id: 'sources', law: '11-one-pipeline', set: 'full', timeoutSeconds: 30, command: adapter('sources') },
  { id: 'secrets', law: '11-one-pipeline', set: 'full', timeoutSeconds: 300, command: adapter('secrets') },
]
