import { posix } from 'node:path'

export const LAW = 'inferOS-workflow-03-import-fences'

/** From the innermost layer to the outermost. A layer may import itself and anything before it. */
const LAYERS = ['libs', 'domains', 'infra', 'apps'] as const
type Layer = (typeof LAYERS)[number]

/** Where a file lives. `unplaced` is inside `inferOS/` but in no layer and not tooling. */
export type Place = Layer | 'tooling' | 'upstream' | 'unplaced'

/** What the rules need to know about the packages in this repository. */
export interface Workspace {
  /** Each upstream package's name, with the subpaths its `exports` publishes (`.`, `./api`). */
  upstream: ReadonlyMap<string, readonly string[]>
  /** The `imports` map of `inferOS/package.json`: `#name` to its target. */
  aliases: ReadonlyMap<string, string>
}

export interface Violation {
  rule: string
  message: string
}

type Target =
  | { kind: 'path'; path: string }
  | { kind: 'package'; name: string; subpath: string }
  | { kind: 'unknown' }

const FORK_PACKAGE = '@inferos/core'
const UPSTREAM_SCOPE = '@gadgets/'
/** Upstream's shared build settings, which our own configs and tooling use. */
const UPSTREAM_TOOLING = '@gadgets/scripts'
/** npm packages the inner layers may use. Node and Cloudflare modules are never among them. */
const INNER_PACKAGES = new Set(['zod'])
const INNER_TEST_PACKAGES = new Set(['vitest', 'fast-check'])
/** `createRequire` would load modules that no import check can see. */
const LOADERS = new Set(['module', 'node:module'])

const PACKAGE = /^(@[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*|[a-z0-9][\w.-]*)(\/.+)?$/i

const isLayer = (place: string): place is Layer => LAYERS.some((layer) => layer === place)

/** Classifies a path given from the repository root. */
export function placeOf(path: string): Place {
  const [root, top = '', ...rest] = path.split('/')
  if (root !== 'inferOS') return 'upstream'
  if (rest.length === 0) return /\.config\.[cm]?[jt]s$/.test(top) ? 'tooling' : 'unplaced'
  return isLayer(top) || top === 'tooling' ? top : 'unplaced'
}

/** Says why `file` may not import `specifier`, or returns undefined when it may. */
export function judge(file: string, specifier: string, workspace: Workspace): Violation | undefined {
  const from = placeOf(file)
  const target = resolve(file, specifier, workspace)
  if (from === 'upstream') {
    return target.kind === 'path' && placeOf(target.path) !== 'upstream'
      ? { rule: 'upstream-to-fork', message: `upstream code may not import ${target.path}` }
      : undefined
  }
  switch (target.kind) {
    case 'unknown':
      return { rule: 'unknown-alias', message: 'this is not a relative path, a package or a declared # alias' }
    case 'path':
      return judgePath(from, target.path)
    case 'package':
      return judgePackage(file, from, target.name, target.subpath, workspace)
  }
}

function judgePath(from: Place, path: string): Violation | undefined {
  if (path.split('/').includes('node_modules')) {
    return { rule: 'package-by-path', message: `import the package by name, not ${path}` }
  }
  const to = placeOf(path)
  if (to === 'upstream') {
    return { rule: 'upstream-by-path', message: `${path} is upstream code; infra/ and apps/ may use what its package exports, by package name` }
  }
  if (from === 'tooling') return undefined
  if (isLayer(from) && isLayer(to) && LAYERS.indexOf(to) <= LAYERS.indexOf(from)) return undefined
  return { rule: 'layer-order', message: `${from}/ may not import ${path}; the order is apps → infra → domains → libs` }
}

function judgePackage(
  file: string, from: Place, name: string, subpath: string, { upstream }: Workspace,
): Violation | undefined {
  const outer = from === 'infra' || from === 'apps'
  if (name === UPSTREAM_TOOLING) {
    return from === 'tooling'
      ? undefined
      : { rule: 'upstream-tooling', message: `${name} is only for inferOS/tooling/ and config files` }
  }
  if (name.startsWith(UPSTREAM_SCOPE)) {
    if (!outer) return { rule: 'upstream-outside-adapters', message: `only infra/ and apps/ may import upstream; ${from}/ may not import ${name}` }
    return upstream.get(name)?.some((exported) => matches(exported, subpath))
      ? undefined
      : { rule: 'upstream-internals', message: `${name} does not export ${subpath}` }
  }
  if (LOADERS.has(name) && from !== 'tooling') {
    return { rule: 'hidden-import', message: `${name} can load modules this check cannot see` }
  }
  if (outer || from === 'tooling' || INNER_PACKAGES.has(name)) return undefined
  if (/\.test\.[cm]?[jt]sx?$/.test(file) && INNER_TEST_PACKAGES.has(name)) return undefined
  return { rule: 'package-not-allowed', message: `${from}/ may not import ${name}; it may use ${[...INNER_PACKAGES].join(', ')}` }
}

function resolve(file: string, specifier: string, workspace: Workspace): Target {
  // Node decodes `%2e` and turns `\` into `/`, so either could hide where a path leads.
  if (/[%\\]/.test(specifier)) return { kind: 'unknown' }
  if (/^\.\.?(?:\/|$)/.test(specifier)) {
    const path = posix.join(posix.dirname(file), specifier.replace(/[?#].*$/, ''))
    return path.startsWith('..') ? { kind: 'unknown' } : { kind: 'path', path }
  }
  if (specifier.startsWith('#')) {
    const target = expandAlias(specifier, workspace.aliases)
    if (target === undefined || target.startsWith('#')) return { kind: 'unknown' }
    return resolve('inferOS/package.json', target, workspace)
  }
  if (specifier === FORK_PACKAGE || specifier.startsWith(`${FORK_PACKAGE}/`)) {
    return { kind: 'path', path: posix.join('inferOS', specifier.slice(FORK_PACKAGE.length)) }
  }
  if (/^(?:node|cloudflare):/.test(specifier)) return { kind: 'package', name: specifier, subpath: '.' }
  const [, name, subpath = ''] = PACKAGE.exec(specifier) ?? []
  return name === undefined ? { kind: 'unknown' } : { kind: 'package', name, subpath: `.${subpath}` }
}

function expandAlias(specifier: string, aliases: Workspace['aliases']): string | undefined {
  const exact = aliases.get(specifier)
  if (exact !== undefined) return exact
  for (const [pattern, target] of aliases) {
    const [prefix = '', suffix] = pattern.split('*')
    if (suffix === undefined || !matches(pattern, specifier)) continue
    return target.replaceAll('*', specifier.slice(prefix.length, specifier.length - suffix.length))
  }
  return undefined
}

/** Whether `value` equals `pattern`, in which one `*` stands for any text. */
function matches(pattern: string, value: string): boolean {
  const [prefix = '', suffix] = pattern.split('*')
  if (suffix === undefined) return value === pattern
  return value.length > prefix.length + suffix.length && value.startsWith(prefix) && value.endsWith(suffix)
}
