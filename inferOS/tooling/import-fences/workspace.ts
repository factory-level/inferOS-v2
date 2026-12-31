import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript6'
import { z } from 'zod'
import type { Violation, Workspace } from './fences.ts'

const versions = z.record(z.string(), z.string()).optional()
const manifest = z.object({
  name: z.string().optional(),
  exports: z.unknown().optional(),
  imports: z.record(z.string(), z.unknown()).optional(),
  dependencies: versions,
  devDependencies: versions,
  optionalDependencies: versions,
  peerDependencies: versions,
})
const compilerConfig = z.object({
  compilerOptions: z.object({
    baseUrl: z.unknown().optional(),
    paths: z.unknown().optional(),
    rootDirs: z.unknown().optional(),
  }).optional(),
})
const FORK_MANIFEST = 'inferOS/package.json'

const readManifest = (root: string, path: string) => manifest.parse(JSON.parse(readFileSync(join(root, path), 'utf8')))

/** Reads what the import rules need from the repository at `root`. */
export function loadWorkspace(root: string): Workspace {
  const upstream = new Map<string, string[]>()
  for (const folder of readdirSync(join(root, 'packages'))) {
    const path = `packages/${folder}/package.json`
    if (!existsSync(join(root, path))) continue
    const { name, exports } = readManifest(root, path)
    if (name !== undefined) upstream.set(name, publicSubpaths(exports))
  }
  const aliases = new Map<string, string>()
  for (const [alias, target] of Object.entries(readManifest(root, FORK_MANIFEST).imports ?? {})) {
    // A target that depends on conditions is left out, so importing it fails as an unknown alias.
    if (typeof target === 'string') aliases.set(alias, target)
  }
  return { upstream, aliases }
}

function publicSubpaths(exports: unknown): string[] {
  if (typeof exports === 'string') return ['.']
  const { data } = z.record(z.string(), z.unknown()).safeParse(exports)
  if (data === undefined) return []
  const entries = Object.entries(data)
  // Without a leading dot the keys are conditions for the package's one entry point.
  if (entries.some(([key]) => !key.startsWith('.'))) return ['.']
  return entries.filter(([, target]) => target !== null).map(([key]) => key)
}

/** Reports settings in one of our config files that would give a module a second name. */
export function aliasProblems(root: string, path: string): Violation[] {
  if (/(?:^|\/)tsconfig[^/]*\.json$/.test(path)) {
    const { config, error } = ts.parseConfigFileTextToJson(path, readFileSync(join(root, path), 'utf8'))
    if (error) throw new Error(`${path} is not valid JSON`)
    const { compilerOptions = {} } = compilerConfig.parse(config)
    return (['baseUrl', 'paths', 'rootDirs'] as const)
      .filter((name) => compilerOptions[name] !== undefined)
      .map((name) => ({ rule: 'hidden-alias', message: `remove ${name}; declare aliases under "imports" in ${FORK_MANIFEST}` }))
  }
  if (!/(?:^|\/)package\.json$/.test(path)) return []
  if (path !== FORK_MANIFEST) {
    return [{ rule: 'hidden-alias', message: `inferOS/ is one package; use ${FORK_MANIFEST}` }]
  }
  const { dependencies, devDependencies, optionalDependencies, peerDependencies } = readManifest(root, path)
  return Object.entries({ ...peerDependencies, ...optionalDependencies, ...devDependencies, ...dependencies })
    .filter(([, version]) => /^workspace:(?![*^~]$)|^(?!workspace:|catalog:)[^:]+:|^\.{0,2}\//.test(version))
    .map(([name, version]) => ({ rule: 'hidden-alias', message: `${name} may not point at ${version}; use the package's own name` }))
}
