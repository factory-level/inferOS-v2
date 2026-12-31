// Rules for one kind of file (law 09). Claude Code loads `.claude/rules/*.md` by itself when it opens
// a matching file. Codex cannot, so scoped-rules-hook.ts hands it the same files. This holds no state:
// a rule comes back each time a matching file is touched, so it survives compaction and reaches subagents.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, matchesGlob, relative, resolve, sep } from 'node:path'
import { readPatch } from '../agent-policy/edits.ts'

export const RULES_FOLDER = '.claude/rules'

export interface ScopedRule {
  /** Globs from the repository root. */
  globs: string[]
  body: string
}

const RULE = /^---\npaths:\n((?: +- "[^"\n]+"\n)+)---\n([\s\S]*\S)\s*$/

/** Reads a rule file, or gives undefined if the two clients could read it differently. */
export function parseRule(text: string): ScopedRule | undefined {
  const [, list = '', body = ''] = RULE.exec(text) ?? []
  const globs = [...list.matchAll(/"([^"]+)"/g)].map(([, glob = '']) => glob)
  // Clients disagree on where a glob without a folder starts, and on negation.
  const clear = globs.length > 0 && globs.every((glob) => /^[^/!][^/]*\//.test(glob))
  return clear ? { globs, body: body.trim() } : undefined
}

/** True if one of the rule's globs matches `path`, given from the repository root. */
export const matchesRule = (rule: ScopedRule, path: string): boolean =>
  rule.globs.some((glob) => matchesGlob(path, glob))

/** The files a Codex tool call names, from the repository root. */
export function touchedFiles(root: string, cwd: string, tool: string, command: string): string[] {
  if (tool === 'apply_patch') return inside(root, readPatch(command).map(({ path }) => resolve(cwd, path)))
  const words = command.split(/[\s'"`;|&<>()=]+/).filter(Boolean)
  // A command can change folder first, so its folders count as starting points too.
  const starts = [cwd, ...words.map((word) => resolve(cwd, word)).filter(isFolder)]
  const files = starts.flatMap((start) => words.map((word) => resolve(start, word))).filter(isFile)
  return inside(root, files)
}

/** The rules for these files, as the text to hand to the agent. Empty if there are none. */
export function guidanceFor(root: string, paths: readonly string[]): string {
  const folder = join(root, RULES_FOLDER)
  if (paths.length === 0 || !existsSync(folder)) return ''
  return readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.md')).toSorted()
    .flatMap((name) => {
      const rule = parseRule(readFileSync(join(folder, name), 'utf8'))
      if (rule === undefined) throw new Error(`${RULES_FOLDER}/${name} is not a valid rule`)
      const path = paths.find((each) => matchesRule(rule, each))
      return path === undefined ? [] : [`${RULES_FOLDER}/${name} applies to ${path}:\n\n${rule.body}`]
    }).join('\n\n')
}

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false
const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false

const inside = (root: string, paths: readonly string[]): string[] =>
  [...new Set(paths.map((path) => relative(root, path).split(sep).join('/')))].filter((path) => !path.startsWith('..'))
