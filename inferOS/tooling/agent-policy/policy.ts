import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, matchesGlob, relative, resolve } from 'node:path'
import { findProtectedEdits, protectedBy } from '../protected-files/protected.ts'
import { readPatch, type ProposedEdit } from './edits.ts'
import { parseObject } from './json.ts'
import { readShell, type ShellCommand } from './shell.ts'

export type Client = 'claude' | 'codex'
export type Decision = 'allow' | 'ask' | 'deny'

/** A tool call, reduced to what the policy looks at. */
export type Action =
  | { kind: 'read'; paths: string[] }
  | { kind: 'edit'; edits: ProposedEdit[] }
  | { kind: 'shell'; command: string; unsandboxed: boolean }
  | { kind: 'service'; tool: string; paths: string[]; input: string }

export interface Verdict {
  decision: Decision
  /** Stable name of the rule that decided. Safe to log. */
  rule: string
}

/** The one list of paths agents are kept away from. The client settings must match it. */
export interface ProtectedPaths {
  /** Repo files that must not be read. */
  secret: string[]
  /** Credential locations in the home folder that must not be read. */
  home: string[]
  /** Repo files only a person may change. */
  protected: string[]
  /** Upstream code. */
  upstream: string[]
}

/** Reads the path list. An incomplete list is an error, never an empty rule. */
export function loadProtectedPaths(file = join(import.meta.dirname, 'protected-paths.json')): ProtectedPaths {
  const list = parseObject(readFileSync(file, 'utf8'))
  const paths = (key: keyof ProtectedPaths): string[] => {
    const value = list[key]
    if (!Array.isArray(value) || value.length === 0) throw new Error(`${key} needs at least one path`)
    return value.map((path: unknown) => {
      if (typeof path !== 'string' || path === '') throw new Error(`${key} has an entry that is not a path`)
      return path
    })
  }
  return { secret: paths('secret'), home: paths('home'), protected: paths('protected'), upstream: paths('upstream') }
}

export const REASONS: Record<string, string> = {
  'secret-read': 'This file can hold secrets. Agents may not open it.',
  'protected-edit': 'Only a person may change agent policy, CI or deployment files. Describe the change you need instead.',
  'reviewed-edit': 'This file decides how other changes are judged. A person has to approve the edit, here and on the pull request.',
  'mutation-opt-out': 'A new "Stryker disable" comment hides code from mutation tests. A person has to approve it.',
  'upstream-edit': 'Upstream code stays untouched. Put the change in inferOS/, or ask the user to approve it.',
  deploy: 'Agents may not deploy. Ask the user to run it.',
  'approval-label': 'Only the user may approve a protected change.',
  push: 'Pushing needs the user\'s approval.',
  github: 'GitHub access needs the user\'s approval.',
  network: 'Installing packages or using the network needs the user\'s approval.',
  'outside-sandbox': 'Running outside the sandbox needs the user\'s approval.',
}

const APPROVAL_LABEL = 'protected-change-approved'
const DEPLOY_SCRIPT = /^(?:.*#)?(?:deploy|publish|preview:(?:deploy|delete|sweep))(?::.*)?$/
const DEPLOY_FILE = /(?:^|\/)(?:preview|(?:upload|promote)-release)\.ts$/
const DEPLOY_TOOL = /(?:^|_|-)(?:deploy|promote|rollback|create_deployment)(?:$|_|-)/i
const LOCAL_WRANGLER = new Set(['check', 'dev', 'docs', 'types'])
const NETWORK_PROGRAM = /^(?:bunx|curl|ftp|nc|ncat|npx|pnpx|rsync|scp|sftp|ssh|telnet|wget)$/
const PACKAGE_RUNNER = /^(?:bun|npm|pnpm|vp|yarn)$/
const PACKAGE_CHANGE = /^(?:add|ci|dlx|i|import|install|link|rebuild|remove|rm|un|uninstall|up|update|upgrade)$/
const WRITES_ALL = /^(?:chmod|chown|dd|mv|patch|rm|rmdir|tee|touch|truncate|unlink)$/
const WRITES_LAST = /^(?:cp|install|ln|rsync)$/
const GIT_WRITES = /^(?:checkout|mv|restore|rm)$/

/** Decides one action. The strictest matching rule wins. */
export function decide(
  action: Action, client: Client, cwd: string, list: ProtectedPaths = loadProtectedPaths(),
): Verdict {
  const verdicts: Verdict[] = []
  const deny = (rule: string) => verdicts.push({ decision: 'deny', rule })
  const ask = (rule: string) => verdicts.push({ decision: 'ask', rule })
  const read = (path: string) => {
    if (isSecret(path, cwd, list)) deny('secret-read')
  }
  const edit = (path: string, byShell: boolean) => {
    read(path)
    const area = editArea(path, cwd, list)
    if (area === 'protected') deny('protected-edit')
    else if (area === 'reviewed') (client === 'codex' ? deny : ask)('reviewed-edit')
    // Builds write into packages/, so shell writes there are left to the clean-diff check in CI.
    else if (area === 'upstream' && !byShell) (client === 'codex' ? deny : ask)('upstream-edit')
  }

  const editAll = (edits: ProposedEdit[]) => {
    edits.forEach(({ path }) => edit(path, false))
    const contents = edits.map(({ path, before = '', after = '' }) => ({ path, before, after }))
    if (findProtectedEdits(contents).some(({ rule }) => rule === 'mutation-opt-out')) {
      (client === 'codex' ? deny : ask)('mutation-opt-out')
    }
  }

  if (action.kind === 'shell') {
    if (action.unsandboxed) ask('outside-sandbox')
    editAll(readPatch(action.command))
    for (const command of readShell(action.command)) {
      command.writes.forEach((path) => edit(path, true))
      writtenArgs(command).forEach((path) => edit(path, true))
      command.args.flatMap((arg) => [arg, ...arg.split(/[=:,]/)]).forEach(read)
      for (const verdict of commandRules(command)) verdicts.push(verdict)
    }
  } else if (action.kind === 'service') {
    action.paths.forEach(read)
    if (DEPLOY_TOOL.test(action.tool)) deny('deploy')
    if (action.input.includes(APPROVAL_LABEL)) deny('approval-label')
  } else if (action.kind === 'edit') {
    editAll(action.edits)
  } else {
    action.paths.forEach(read)
  }
  return verdicts.find(({ decision }) => decision === 'deny') ?? verdicts[0]
    ?? { decision: 'allow', rule: 'none' }
}

function* commandRules({ program, args }: ShellCommand): Generator<Verdict> {
  const names = args.filter((arg) => !arg.startsWith('-'))
  if (/^wrangler(?:@.+)?$/.test(program) && names[0] !== undefined && !LOCAL_WRANGLER.has(names[0])) {
    yield { decision: 'deny', rule: 'deploy' }
  }
  if (PACKAGE_RUNNER.test(program)) {
    if (names.some((name) => DEPLOY_SCRIPT.test(name))) yield { decision: 'deny', rule: 'deploy' }
    if (names.some((name) => PACKAGE_CHANGE.test(name))) yield { decision: 'ask', rule: 'network' }
  }
  const started = /^(?:bun|deno|node|tsx)$/.test(program) ? args : [program]
  if (started.some((word) => DEPLOY_FILE.test(word)) && !names.includes('config')) {
    yield { decision: 'deny', rule: 'deploy' }
  }
  if (NETWORK_PROGRAM.test(program)) {
    const text = args.join(' ')
    if (text.includes('api.cloudflare.com')) yield { decision: 'deny', rule: 'deploy' }
    if (text.includes(APPROVAL_LABEL)) yield { decision: 'deny', rule: 'approval-label' }
    yield { decision: 'ask', rule: 'network' }
  }
  if (program === 'gh') {
    if (args.some((arg) => arg.includes(APPROVAL_LABEL))) {
      yield { decision: 'deny', rule: 'approval-label' }
    }
    if (names[0] === 'auth' && names[1] === 'token') yield { decision: 'deny', rule: 'secret-read' }
    yield { decision: 'ask', rule: 'github' }
  }
  if (program === 'git' && gitCommand(args)[0] === 'push') yield { decision: 'ask', rule: 'push' }
}

/** Drops Git's own options, so the subcommand comes first. */
function gitCommand(args: string[]): string[] {
  let index = 0
  for (let arg = args[index]; arg?.startsWith('-'); arg = args[index]) {
    index += /^(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path)$/.test(arg) ? 2 : 1
  }
  return args.slice(index)
}

function writtenArgs({ program, args }: ShellCommand): string[] {
  const paths = args.filter((arg) => !arg.startsWith('-')).map((arg) => arg.replace(/^of=/, ''))
  if (WRITES_ALL.test(program)) return paths
  if (WRITES_LAST.test(program)) return paths.slice(-1)
  if (/^(?:sed|perl)$/.test(program) && args.some((arg) => /^(?:-\w*i|--in-place)/.test(arg))) return paths
  if (program === 'git' && GIT_WRITES.test(gitCommand(args)[0] ?? '')) return gitCommand(args).slice(1)
  return []
}

/** The path as given and after following links, so neither a link nor its target gets around a rule. */
function spellings(path: string, cwd: string): string[] {
  const home = path.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir())
  const full = isAbsolute(home) ? resolve(home) : resolve(cwd, home)
  let existing = full
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing)
  return [...new Set([full, join(realpathSync(existing), relative(existing, full))])]
}

/** The checkout that holds `path`, if it is one of this fork. Covers sibling worktrees too. */
function checkoutOf(path: string): string | undefined {
  for (let folder = path; dirname(folder) !== folder; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) {
      return existsSync(join(folder, 'inferOS')) ? folder : undefined
    }
  }
  return undefined
}

const matches = (path: string, patterns: string[]) =>
  patterns.some((pattern) =>
    matchesGlob(path, pattern) || (pattern.endsWith('/**') && path === pattern.slice(0, -3)))

function isSecret(path: string, cwd: string, list: ProtectedPaths): boolean {
  if (path === '' || path.includes('\0') || path.length > 4096) return false
  return spellings(path, cwd).some((full) => {
    if (list.home.some((entry) => {
      const place = join(homedir(), entry.slice(2))
      return full === place || full.startsWith(`${place}/`)
    })) return true
    const root = checkoutOf(full)
    // Patterns that start with **/ hold everywhere. The others name files in this repo.
    return matches(root === undefined ? basename(full) : relative(root, full), list.secret)
  })
}

function editArea(path: string, cwd: string, list: ProtectedPaths): 'protected' | 'reviewed' | 'upstream' | undefined {
  if (path === '' || path.includes('\0') || path.length > 4096) return undefined
  const inRepo = spellings(path, cwd).flatMap((full) => {
    const root = checkoutOf(full)
    return root === undefined ? [] : [relative(root, full)]
  })
  if (inRepo.some((file) => matches(file, list.protected))) return 'protected'
  // CI checks this same list on every pull request.
  if (inRepo.some((file) => protectedBy(file) !== undefined)) return 'reviewed'
  return inRepo.some((file) => matches(file, list.upstream)) ? 'upstream' : undefined
}
