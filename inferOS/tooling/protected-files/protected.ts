// Runs from a bare checkout in CI, so nothing here may import an npm package.

import { CRITICAL } from './critical.ts'

/** A group of files only a maintainer may change. */
export interface ProtectedGroup {
  name: string
  /** What an unreviewed change could do. */
  reason: string
  /** Paths from the repository root. `*` stays inside one folder and `**` crosses folders. */
  paths: readonly string[]
}

/** One changed file. `before` and `after` are empty when the file is new or deleted. */
export interface Edit {
  path: string
  before: string
  after: string
}

export interface Finding {
  path: string
  rule: string
  message: string
}

export const PROTECTED: readonly ProtectedGroup[] = [
  {
    name: 'agent-policy',
    reason: 'it sets what agents are told and allowed to do',
    paths: [
      '**/AGENTS.md', '**/CLAUDE.md', 'REVIEW.md', 'ESCALATION_RULES.md', '**/CODEOWNERS',
      '**/.claude/**', '**/.codex/**', '**/.agents/**', '**/.mcp.json',
    ],
  },
  {
    name: 'checks',
    reason: 'it decides whether other changes pass',
    paths: [
      'inferOS/tooling/**', 'inferOS/domains/change-approval/**', '.github/**', 'scripts/**',
      '**/vite.config.*', '**/vitest*.config.*', '**/stryker*.*', '**/tsconfig*.json',
    ],
  },
  {
    name: 'dependencies',
    reason: 'it decides which outside code runs, and which commands do',
    paths: ['package.json', 'inferOS/package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', '**/.npmrc', '.nvmrc', 'inferOS/upstream.json'],
  },
  {
    name: 'deployment',
    reason: 'it decides what is deployed, and where',
    paths: ['**/wrangler*.jsonc', '**/wrangler*.json', '**/wrangler*.toml', '**/cloudflare.config.ts'],
  },
  {
    name: 'interfaces',
    reason: 'the kernel and every gatekeeper depend on it',
    paths: ['packages/workshop-shared/src/api.ts', 'packages/workshop-shared/src/gatekeeper.ts'],
  },
  {
    name: 'expectations',
    reason: 'it says what correct behavior is',
    paths: [
      'inferOS/**/*.acceptance.test.ts', 'inferOS/**/acceptance/**',
      'inferOS/**/requirements/**', 'inferOS/**/requirements.*', 'inferOS/**/*.cases.json',
    ],
  },
  {
    name: 'generated',
    reason: 'it records which files are generated, and from what',
    paths: ['inferOS/**/*manifest*.json'],
  },
]

const COMPILED = PROTECTED.map((group) => ({ group, patterns: group.paths.map(toRegExp) }))
const CRITICAL_COMPILED = CRITICAL.map((entry) => ({ entry, patterns: entry.paths.map(toRegExp) }))
const SOURCE = /\.[cm]?[jt]sx?$/
const MUTATION_OPT_OUT = /Stryker\s+disable/i

/** The group that protects `path`, if any. Case is ignored, as some file systems ignore it. */
export function protectedBy(path: string): ProtectedGroup | undefined {
  return COMPILED.find(({ patterns }) => patterns.some((pattern) => pattern.test(path)))?.group
}

/** Whether an edit's contents matter, and not only its path. */
export const isSource = (path: string): boolean => SOURCE.test(path)

/**
 * Lists what in these edits needs a maintainer. Hooks and CI both decide with this function. A
 * `critical-` finding needs review before merge. It does not stop the edit itself.
 */
export function findProtectedEdits(edits: readonly Edit[]): Finding[] {
  const inProtectedFiles = edits.flatMap(({ path }): Finding[] => {
    const group = protectedBy(path)
    return group ? [{ path, rule: `protected-${group.name}`, message: group.reason }] : []
  })

  const withCriticalEffects = edits.flatMap(({ path }) => CRITICAL_COMPILED
    .filter(({ patterns }) => patterns.some((pattern) => pattern.test(path)))
    .map(({ entry }): Finding => ({ path, rule: `critical-${entry.effect}`, message: `it affects ${entry.affects}` })))

  // A comment that was only moved is not new, so removed ones are matched across all the edits.
  const known = edits.flatMap(({ path, before }) => optOuts(path, before))
  const newOptOuts = edits.flatMap(({ path, after }) => optOuts(path, after).flatMap((line): Finding[] => {
    const index = known.indexOf(line)
    if (index < 0) return [{ path, rule: 'mutation-opt-out', message: 'a new "Stryker disable" comment hides code from mutation tests' }]
    known.splice(index, 1)
    return []
  }))
  return [...inProtectedFiles, ...withCriticalEffects, ...newOptOuts]
}

function optOuts(path: string, text: string): string[] {
  if (!isSource(path)) return []
  return text.split('\n').map((line) => line.trim()).filter((line) => MUTATION_OPT_OUT.test(line))
}

function toRegExp(glob: string): RegExp {
  const source = glob.split(/(\*\*\/|\*\*|\*)/).map((part) => {
    if (part === '**/') return '(?:.*/)?'
    if (part === '**') return '.*'
    if (part === '*') return '[^/]*'
    return part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
  })
  return new RegExp(`^${source.join('')}$`, 'is')
}
