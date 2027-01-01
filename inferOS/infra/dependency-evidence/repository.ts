/** Reads what a commit of this repository resolves to. It never installs, fetches or runs a package. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { compareDependencies, missingFacts, type PackageFacts, type Side } from '../../libs/dependency-evidence/delta.ts'
import { parseLockfile, readBuildPermissions } from '../../libs/dependency-evidence/lockfile.ts'
import { readJson } from './provenance.ts'

export interface Revision {
  revision: string
  lockfile: string
  /** `vendored` is always empty: nothing here finds copied code yet. */
  side: Side
}

const packageFile = z.object({
  name: z.string(),
  version: z.string(),
  license: z.string().trim().min(1),
  scripts: z.record(z.string(), z.string()).default({}),
})

/** Resolve the ref once. An installation supplies metadata only for its exact lockfile. */
export function readRevision(root: string, ref: string, installedRoot = root): Revision {
  const revision = execFileSync('git', ['-C', root, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
  const [lockfile, workspace] = readObjects(root, [`${revision}:pnpm-lock.yaml`, `${revision}:pnpm-workspace.yaml`])
  if (lockfile === undefined || workspace === undefined) throw new Error(`${ref} is not a commit with a lockfile`)
  const store = join(installedRoot, 'node_modules/.pnpm')
  const installedLock = join(store, 'lock.yaml')
  return {
    revision,
    lockfile: lockfile.text,
    side: {
      lock: parseLockfile(lockfile.text),
      builds: readBuildPermissions(workspace.text),
      facts: existsSync(installedLock) && readFileSync(installedLock, 'utf8') === lockfile.text
        ? readInstalledFacts(store) : new Map<string, PackageFacts>(),
      vendored: [],
    },
  }
}

/** Keep a partial delta visible. A missing package on either side rules out a clean verdict. */
export function compareRevisions(base: Revision, head: Revision) {
  const missing = { base: missingFacts(base.side), head: missingFacts(head.side) }
  const changes = compareDependencies(base.side, head.side)
  const result = missing.base.length || missing.head.length ? 'incomplete' : changes.length ? 'review' : 'unchanged'
  return { base: base.revision, head: head.revision, result, changes, missing }
}

/** Reads Git objects with one command. Throws when one is missing. */
function readObjects(root: string, names: string[]): { id: string; text: string }[] {
  let rest = execFileSync('git', ['-C', root, 'cat-file', '--batch'], { input: names.join('\n'), maxBuffer: 64 * 1024 * 1024 })
  return names.map((name) => {
    // Each object is `<id> <type> <size>`, a line break, its bytes and another line break.
    const start = rest.indexOf('\n') + 1
    const [, id, size] = /^([0-9a-f]{40}) \w+ (\d+)\n$/.exec(rest.subarray(0, start).toString('utf8')) ?? []
    if (id === undefined) throw new Error(`Git has no ${name}`)
    const end = start + Number(size)
    const text = rest.subarray(start, end).toString('utf8')
    rest = rest.subarray(end + 1)
    return { id, text }
  })
}

/** Inspect the local store only. Use readRevision to bind facts to a specific lockfile. */
export function readInstalledFacts(store: string): Map<string, PackageFacts> {
  const facts = new Map<string, PackageFacts>()
  for (const folder of readdirSync(store)) {
    const [, scope = '', name] = /^(@[^+@]+\+)?([^@+]+)@/.exec(folder) ?? []
    if (name === undefined) continue
    const location = join(store, folder, 'node_modules', scope.replace('+', '/') + name)
    const file = join(location, 'package.json')
    const parsed = packageFile.safeParse(existsSync(file) ? readJson(readFileSync(file, 'utf8')) : undefined)
    if (!parsed.success) continue
    const { version, license, scripts } = parsed.data
    // Only the digest travels. An install command may contain arbitrary text.
    const hooks = ['preinstall', 'install', 'postinstall'].map((script) => scripts[script])
    const native = existsSync(join(location, 'binding.gyp'))
    const installScript = native || hooks.some((command) => command !== undefined)
    const digest = createHash('sha256').update(JSON.stringify([hooks, native])).digest('hex')
    facts.set(`${parsed.data.name}@${version}`, { license, installScript, ...(installScript && { installScriptSha256: digest }) })
  }
  return facts
}
