// The rules for instruction files (law 09). Pure: callers supply the files.

import { posix } from 'node:path'
import { matchesRule, parseRule, RULES_FOLDER } from './scoped-rules.ts'

/** The repository's files, by path from its root. */
export interface Files {
  paths: ReadonlySet<string>
  read: (path: string) => string
}

export interface Finding {
  path: string
  line: number
  rule:
    | 'missing-file' | 'missing-pointer' | 'missing-section' | 'too-long' | 'over-codex-limit'
    | 'claude-copy' | 'hides-agents' | 'command-outside-guide' | 'broken-link' | 'missing-script'
    | 'bad-rule' | 'unused-rule' | 'codex-misses-rules'
  message: string
}

/** Where a session working on the fork starts. */
export const ENTRY = 'inferOS/AGENTS.md'
/** The only home of shared commands. */
export const GUIDE = 'inferOS/docs/development.md'
/** What every session must be able to find in the entry file. */
export const SECTIONS = ['Where to edit', 'Checks', 'Protected files', 'When to stop'] as const

const MAX_LINES = 60
const MAX_BYTES = 4096
/** A scoped rule is repeated on every matching call in Codex, so it has to be much shorter. */
const MAX_RULE_LINES = 30
const MAX_RULE_BYTES = 1536
const CODEX_HOOKS = '.codex/hooks.json'
/** Codex's default `project_doc_max_bytes`, shared by every AGENTS.md from the root down. */
const CODEX_BYTES = 32 * 1024
const IMPORT = '@AGENTS.md'

const COMMAND = /`(?:pnpm|npm|npx|node|make|codex|claude)\s[^`]*`/
const SCRIPT = /\bnode (inferOS\/[\w./-]+\.[cm]?[jt]s)\b/g
const LINK = /\]\(\s*<?([^)\s>]+)/g
const DEFINITION = /^ {0,3}\[[^\]\n]+\]:\s*<?([^\s>]+)/gm
const NAMED_GUIDE = /`([\w./-]*AGENTS\.md)`/g

/** Finds every problem in the fork's instruction files and docs. */
export function checkInstructions(files: Files): Finding[] {
  const inFork = [...files.paths].filter((path) => path.startsWith('inferOS/') && path.endsWith('.md'))
  const entries = inFork.filter((path) => posix.basename(path) === 'AGENTS.md')
  const required = [ENTRY, GUIDE, 'AGENTS.md'].filter((path) => !files.paths.has(path))
  return [
    ...required.map((path) => finding(path, 1, 'missing-file', 'both clients need this file')),
    ...checkRoot(files),
    ...checkEntryPoint(files),
    ...entries.flatMap((path) => checkEntrySize(files, path)),
    ...entries.flatMap((path) => findCommands(path, files.read(path))),
    ...checkClaudeFiles(files, entries),
    ...checkScopedRules(files),
    ...inFork.flatMap((path) => [...findBrokenLinks(files, path), ...findMissingScripts(files, path)]),
    ...findCopiedCommands(files, inFork.filter((path) => path !== GUIDE && !entries.includes(path))),
  ]
}

/**
 * The commands under "Checks" in the guide, so that nothing else has to repeat them. `fork` is the
 * first block, for every change; `all` adds the blocks after it.
 */
export function guideCommands(guide: string): { fork: string[]; all: string[] } {
  const section = /^## Checks$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(guide)?.[1] ?? ''
  const blocks = [...section.matchAll(/^```sh$([\s\S]*?)^```$/gm)].map(([, block = '']) =>
    block.split('\n').map(withoutComment).filter(Boolean))
  const [fork = []] = blocks
  if (fork.length === 0) throw new Error(`${GUIDE} lists no commands under "Checks"`)
  return { fork, all: blocks.flat() }
}

function checkRoot(files: Files): Finding[] {
  const findings = ['CLAUDE.md', '.claude/CLAUDE.md'].filter((path) => files.paths.has(path)).map((path) =>
    finding(path, 1, 'hides-agents', "Claude Code would stop reading upstream's AGENTS.md files"))
  if (!files.paths.has('AGENTS.md')) return findings

  const root = files.read('AGENTS.md')
  if (!root.includes(ENTRY)) {
    findings.push(finding('AGENTS.md', 1, 'missing-pointer', `it must name ${ENTRY}, or Codex never sees it`))
  }
  // Upstream names its package guides in code spans, not links.
  const named = matches(root, NAMED_GUIDE).filter(({ value }) => !files.paths.has(value))
  return [
    ...findings,
    ...named.map(({ value, line }) => finding('AGENTS.md', line, 'broken-link', value)),
    ...findBrokenLinks(files, 'AGENTS.md'),
  ]
}

function checkEntryPoint(files: Files): Finding[] {
  if (!files.paths.has(ENTRY)) return []
  const text = files.read(ENTRY)
  const headings = new Set(text.split('\n').filter((line) => line.startsWith('## ')).map((line) => line.slice(3).trim()))
  const findings = SECTIONS.filter((section) => !headings.has(section)).map((section) =>
    finding(ENTRY, 1, 'missing-section', `"## ${section}"`))
  if (!links(text).some(({ value }) => resolveLink(ENTRY, value).path === GUIDE)) {
    findings.push(finding(ENTRY, 1, 'missing-pointer', `it must link to ${GUIDE}`))
  }
  return findings
}

function checkEntrySize(files: Files, path: string): Finding[] {
  const text = files.read(path)
  const lines = text.trimEnd().split('\n').length
  const bytes = Buffer.byteLength(text)
  const findings: Finding[] = []
  if (lines > MAX_LINES || bytes > MAX_BYTES) {
    findings.push(finding(path, 1, 'too-long',
      `${lines} lines and ${bytes} bytes; the limits are ${MAX_LINES} and ${MAX_BYTES}`))
  }
  const chain = parents(path).map((folder) => posix.join(folder, 'AGENTS.md')).filter((file) => files.paths.has(file))
  const total = chain.reduce((sum, file) => sum + Buffer.byteLength(files.read(file)), 0)
  if (total > CODEX_BYTES) {
    findings.push(finding(path, 1, 'over-codex-limit',
      `${total} bytes with the AGENTS.md files above it; Codex reads ${CODEX_BYTES}`))
  }
  return findings
}

/** Each AGENTS.md needs a CLAUDE.md beside it that only imports it, so the two cannot disagree. */
function checkClaudeFiles(files: Files, entries: readonly string[]): Finding[] {
  const beside = entries.map((path) => path.replace(/AGENTS\.md$/, 'CLAUDE.md'))
  const missing = beside.filter((path) => !files.paths.has(path)).map((path) =>
    finding(path, 1, 'missing-file', `add it with the one line ${IMPORT}`))
  const copies = [...files.paths]
    .filter((path) => path.startsWith('inferOS/') && posix.basename(path) === 'CLAUDE.md')
    .filter((path) => !beside.includes(path) || files.read(path).trim() !== IMPORT)
    .map((path) => finding(path, 1, 'claude-copy', `it may only hold ${IMPORT}, beside an AGENTS.md`))
  return [...missing, ...copies]
}

/** Each rule has to mean the same to both clients, match something, and reach Codex. */
function checkScopedRules(files: Files): Finding[] {
  const rules = [...files.paths].filter((path) => /(?:^|\/)\.claude\/rules\/.*\.md$/.test(path))
  const findings = rules.flatMap((path) => {
    const text = files.read(path)
    const rule = parseRule(text)
    if (rule === undefined || !path.startsWith(`${RULES_FOLDER}/`)) {
      return [finding(path, 1, 'bad-rule',
        `put it in ${RULES_FOLDER}/ and start it with a "paths:" list of quoted globs that name a folder`)]
    }
    const lines = text.trimEnd().split('\n').length
    const bytes = Buffer.byteLength(text)
    return [
      ...(lines > MAX_RULE_LINES || bytes > MAX_RULE_BYTES
        ? [finding(path, 1, 'too-long',
          `${lines} lines and ${bytes} bytes; the limits are ${MAX_RULE_LINES} and ${MAX_RULE_BYTES}`)]
        : []),
      ...rule.globs.filter((glob) => ![...files.paths].some((file) => matchesRule({ ...rule, globs: [glob] }, file)))
        .map((glob) => finding(path, 1, 'unused-rule', `no file matches ${glob}`)),
      ...findCommands(path, text),
      ...findBrokenLinks(files, path),
    ]
  })
  const reachesCodex = files.paths.has(CODEX_HOOKS) && files.read(CODEX_HOOKS).includes('/instructions/scoped-rules-hook.ts')
  if (rules.length > 0 && !reachesCodex) {
    findings.push(finding(CODEX_HOOKS, 1, 'codex-misses-rules', 'it must run scoped-rules-hook.ts after each tool call'))
  }
  return findings
}

function findCommands(path: string, text: string): Finding[] {
  return text.split('\n').flatMap((line, index) =>
    /^\s*(?:```|~~~)\s*\w/.test(line) || COMMAND.test(line)
      ? [finding(path, index + 1, 'command-outside-guide', `move it to ${GUIDE} and link there`)]
      : [])
}

/** Finds whole lines that repeat a shared command. Its use with other arguments is not a copy. */
function findCopiedCommands(files: Files, docs: readonly string[]): Finding[] {
  if (!files.paths.has(GUIDE)) return []
  const shared = new Set(guideCommands(files.read(GUIDE)).all)
  return docs.flatMap((path) => files.read(path).split('\n').flatMap((line, index) =>
    shared.has(withoutComment(line))
      ? [finding(path, index + 1, 'command-outside-guide', `link to ${GUIDE} instead`)]
      : []))
}

const withoutComment = (line: string): string => line.replace(/\s+#.*$/, '').trim()

function findMissingScripts(files: Files, path: string): Finding[] {
  return matches(files.read(path), SCRIPT)
    .filter(({ value }) => !files.paths.has(value))
    .map(({ value, line }) => finding(path, line, 'missing-script', value))
}

function findBrokenLinks(files: Files, path: string): Finding[] {
  return links(files.read(path)).flatMap(({ value, line }) => {
    const { path: target, anchor } = resolveLink(path, value)
    const found = target === '.' || files.paths.has(target) || isFolder(files, target)
    const anchorFound = anchor === '' || !target.endsWith('.md') || (found && anchors(files.read(target)).has(anchor))
    return found && anchorFound ? [] : [finding(path, line, 'broken-link', value)]
  })
}

/** Links to other files or headings, leaving out web links and anything shown as code. */
function links(text: string): { value: string; line: number }[] {
  const prose = withoutFences(text).replace(/`[^`\n]*`/g, (code) => ' '.repeat(code.length))
  return [...matches(prose, LINK), ...matches(prose, DEFINITION)]
    .filter(({ value }) => !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value))
}

function resolveLink(from: string, link: string): { path: string; anchor: string } {
  const [target = '', anchor = ''] = decodeURI(link).split('#')
  if (target === '') return { path: from, anchor }
  const base = target.startsWith('/') ? '.' : posix.dirname(from)
  return { path: posix.join(base, target).replace(/(?<=.)\/$/, ''), anchor }
}

/** The heading anchors GitHub gives a Markdown file. */
function anchors(text: string): Set<string> {
  const found = new Set<string>()
  for (const [, heading = ''] of withoutFences(text).matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
    const slug = heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
    let unique = slug
    for (let count = 1; found.has(unique); count++) unique = `${slug}-${count}`
    found.add(unique)
  }
  return found
}

/** Blanks fenced code but keeps every line, so line numbers stay right. */
function withoutFences(text: string): string {
  let fence = ''
  return text.split('\n').map((line) => {
    const marker = /^\s*(```|~~~)/.exec(line)?.[1] ?? ''
    if (fence === '' && marker === '') return line
    if (fence === '') fence = marker
    else if (marker === fence) fence = ''
    return ''
  }).join('\n')
}

function matches(text: string, pattern: RegExp): { value: string; line: number }[] {
  return [...text.matchAll(pattern)].map((match) => ({
    value: match[1] ?? '',
    line: text.slice(0, match.index).split('\n').length,
  }))
}

function parents(path: string): string[] {
  const folder = posix.dirname(path)
  return folder === '.' ? ['.'] : [...parents(folder), folder]
}

const isFolder = (files: Files, path: string): boolean =>
  [...files.paths].some((file) => file.startsWith(`${path}/`))

const finding = (path: string, line: number, rule: Finding['rule'], message: string): Finding =>
  ({ path, line, rule, message })
