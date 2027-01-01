/**
 * Reads the parts of pnpm's files that say what was resolved. It knows only the small part of YAML that
 * pnpm writes. Anything else throws, because a skipped line would be a dependency nobody reviewed.
 */

/** Text, or named children. List items are children whose names start with `- `. */
type Tree = string | Map<string, Tree>

export interface ResolvedPackage {
  integrity: string | undefined
  /** `registry`, or where else the package comes from. */
  source: string
  /** The `name@version` of each package it uses, sorted. */
  dependsOn: string[]
}

export interface DirectDependency {
  name: string
  /** A `name@version`, or the folder of a workspace. */
  target: { kind: 'package'; key: string; id: string } | { kind: 'workspace'; folder: string }
  development: boolean
}

export interface Lockfile {
  /** Every workspace folder, with what it asks for itself. */
  importers: ReadonlyMap<string, readonly DirectDependency[]>
  /** Every resolved package by `name@version`, development tools included. */
  packages: ReadonlyMap<string, ResolvedPackage>
  /** What each resolved variant uses. One package has several when its peers differ. */
  variants: ReadonlyMap<string, readonly string[]>
}

const REGISTRY = 'https://registry.npmjs.org/'
const LINE = /^( *)(?:(- )(.*)|(?:'((?:[^']|'')+)'|"([^"\\]+)"|([^\s'"#?&*!|>%@`{}[\],-].*?)):(?: +(.*))?)$/
const FLOW_PAIR = /^('(?:[^']|'')+'|[\w-]+): ('(?:[^']|'')*'|[^,'"{}[\]]+)(?:, |$)/

/** Reads a lockfile. Throws when it is not complete or has a format this does not know. */
export function parseLockfile(text: string): Lockfile {
  const root = parseTree(text)
  const version = root.get('lockfileVersion')
  if (version !== '9.0') throw new Error(`lockfile version ${typeof version === 'string' ? version : 'missing'} is not supported`)
  const snapshots = children(root, 'snapshots')
  const resolve = (name: string, reference: string): string => {
    const key = [`${name}@${reference}`, reference].find((candidate) => snapshots.has(candidate))
    if (key === undefined) throw new Error(`the lockfile has no package for ${name} ${reference}`)
    return key
  }
  const variants = new Map([...snapshots].map(([key, snapshot]) => [
    key,
    ['dependencies', 'optionalDependencies'].flatMap((group) =>
      [...children(snapshot, group, true)].map(([name, reference]) => resolve(name, textOf(reference, name)))),
  ]))
  const sources = new Map([...children(root, 'packages')].map(([id, entry]) =>
    [id, readResolution(children(entry, 'resolution'), id)]))
  return {
    variants,
    packages: packagesFor(sources, variants),
    importers: new Map([...children(root, 'importers')].map(([folder, entry]) => [folder, readImporter(folder, entry, resolve)])),
  }
}

/** Use one resolution rule for the whole inventory and for the selected distribution. */
function packagesFor(
  sources: ReadonlyMap<string, Omit<ResolvedPackage, 'dependsOn'>>,
  variants: Lockfile['variants'],
  selected?: ReadonlySet<string>,
) {
  const dependencies = new Map<string, Set<string>>()
  // The full inventory includes even a source with no snapshot. A build includes only reachable variants.
  if (!selected) for (const id of sources.keys()) dependencies.set(id, new Set())
  for (const key of selected ?? variants.keys()) {
    const id = idOf(key)
    const edges = dependencies.get(id) ?? new Set<string>()
    for (const dependency of variants.get(key) ?? []) edges.add(idOf(dependency))
    dependencies.set(id, edges)
  }
  return new Map([...dependencies].map(([id, edges]) => {
    const source = sources.get(id)
    if (!source) throw new Error(`the lockfile does not say where ${id} comes from`)
    return [id, { ...source, dependsOn: [...edges].toSorted() }]
  }))
}

/** Iterating a Set visits each newly discovered node once, even in cycles. */
function reachable(roots: Iterable<string>, adjacent: (id: string) => readonly string[]) {
  const reached = new Set(roots)
  for (const id of reached) for (const next of adjacent(id)) reached.add(next)
  return reached
}

/** Follow workspace links first. Only those workspaces can contribute packages to this build. */
export function productionGraph({ importers, variants, packages }: Lockfile, folder: string) {
  const roots: string[] = []
  const workspaces = reachable([folder], (path) => {
    const direct = importers.get(path)
    if (!direct) throw new Error(`the lockfile has no workspace ${path}`)
    return direct.flatMap(({ development, target }) => {
      if (development) return []
      if (target.kind === 'workspace') return [target.folder]
      roots.push(target.key)
      return []
    })
  })
  const shipped = reachable(roots, (key) => variants.get(key) ?? [])
  return { workspaces, tree: packagesFor(packages, variants, shipped) }
}

/** Every package that ships with a workspace, including through the workspaces it links to. */
export const productionTree = (lock: Lockfile, folder: string) => productionGraph(lock, folder).tree

/** Reads `allowBuilds` in `pnpm-workspace.yaml`: whether each package may run its install script. */
export function readBuildPermissions(workspaceFile: string): Map<string, boolean> {
  return new Map([...children(parseTree(workspaceFile), 'allowBuilds')].map(([name, value]) => {
    if (value !== 'true' && value !== 'false') throw new Error(`allowBuilds: ${name} is neither true nor false`)
    return [name, value === 'true']
  }))
}

/** Drops the peer versions that pnpm writes after a package in brackets. */
const idOf = (key: string): string => key.replace(/\(.*$/, '')

function readResolution(resolution: Map<string, Tree>, id: string): Omit<ResolvedPackage, 'dependsOn'> {
  const { integrity, tarball, ...rest } = Object.fromEntries([...resolution].map(([name, value]) => [name, textOf(value, id)]))
  const other = Object.entries(rest).toSorted().map(([name, value]) => `${name} ${value}`)
  const elsewhere = tarball === undefined || tarball.startsWith(REGISTRY) ? other : [`tarball ${tarball}`, ...other]
  if (integrity === undefined && elsewhere.length === 0) throw new Error(`the lockfile has no integrity for ${id}`)
  return { integrity, source: elsewhere.length === 0 ? 'registry' : elsewhere.join(', ') }
}

function readImporter(folder: string, entry: Tree, resolve: (name: string, reference: string) => string): DirectDependency[] {
  return ['dependencies', 'optionalDependencies', 'devDependencies'].flatMap((group) =>
    [...children(entry, group, true)].map(([name, dependency]) => {
      const reference = textOf(childOf(dependency, 'version'), name)
      const development = group === 'devDependencies'
      if (reference.startsWith('link:')) {
        return { name, development, target: { kind: 'workspace', folder: joinFolder(folder, reference.slice('link:'.length)) } as const }
      }
      const key = resolve(name, reference)
      return { name, development, target: { kind: 'package', key, id: idOf(key) } as const }
    }))
}

function joinFolder(from: string, to: string): string {
  const parts = from === '.' ? [] : from.split('/')
  for (const part of to.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) throw new Error(`${to} leaves the repository`)
    } else if (part !== '.') parts.push(part)
  }
  return parts.length === 0 ? '.' : parts.join('/')
}

const childOf = (tree: Tree, name: string): Tree | undefined => typeof tree === 'string' ? undefined : tree.get(name)

function children(tree: Tree, name: string, optional = false): Map<string, Tree> {
  const found = childOf(tree, name)
  if (found instanceof Map) return found
  if (optional) return new Map()
  throw new Error(`expected a section named ${name}`)
}

function textOf(value: Tree | undefined, what: string): string {
  if (typeof value !== 'string') throw new Error(`expected text for ${what}`)
  return value
}

const unquote = (text: string): string => text.startsWith("'") ? text.slice(1, -1).replaceAll("''", "'") : text

function parseTree(text: string): Map<string, Tree> {
  const root = new Map<string, Tree>()
  const open = [{ indent: 0, node: root }]
  /** The last line was a name without a value, so deeper lines belong to it. */
  let parent: Map<string, Tree> | undefined
  /** Lines deeper than this continue a block of text, which nothing here needs. */
  let blockIndent: number | undefined

  for (const [index, line] of text.split('\n').entries()) {
    const fail = (why: string): never => { throw new Error(`line ${index + 1}: ${why}`) }
    const indent = line.search(/\S/)
    if (indent < 0) continue
    if (blockIndent !== undefined && indent > blockIndent) continue
    blockIndent = undefined
    if (line[indent] === '#') continue

    const match = LINE.exec(line) ?? fail('syntax this reader does not know')
    const [, , item, itemText = '', single, double, plain, value = ''] = match
    while (indent < (open.at(-1)?.indent ?? 0)) open.pop()
    if (indent > (open.at(-1)?.indent ?? 0)) open.push({ indent, node: parent ?? fail('unexpected indentation') })
    const node = open.at(-1)?.node
    if (node === undefined || open.at(-1)?.indent !== indent) return fail('unexpected indentation')
    parent = undefined

    const name = item === undefined ? single?.replaceAll("''", "'") ?? double ?? plain ?? '' : `- ${itemText}`
    if (node.has(name)) fail('a repeated name')
    if (item !== undefined) node.set(name, itemText)
    else if (/^[|>][-+]?$/.test(value)) {
      node.set(name, '')
      blockIndent = indent
    } else if (value === '' || value.startsWith('#')) {
      parent = new Map()
      node.set(name, parent)
    } else node.set(name, value.startsWith('{') ? parseFlow(value, fail) : parseScalar(value))
  }
  return root
}

function parseScalar(value: string): string {
  if (value.startsWith('"')) return value.replace(/^"(.*)"$/, '$1')
  return value.startsWith("'") ? unquote(value) : value.replace(/ +#.*$/, '')
}

function parseFlow(value: string, fail: (why: string) => never): Map<string, Tree> {
  const result = new Map<string, Tree>()
  if (!value.endsWith('}')) return fail('an unfinished { } group')
  let rest = value.slice(1, -1)
  while (rest !== '') {
    const [whole, name = '', content = ''] = FLOW_PAIR.exec(rest) ?? fail('syntax this reader does not know')
    result.set(unquote(name), unquote(content))
    rest = rest.slice(whole.length)
  }
  return result
}
