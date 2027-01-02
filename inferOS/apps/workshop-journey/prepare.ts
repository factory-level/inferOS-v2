import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { runStatus, type RunView } from '../workshop-launch/launcher.ts'
import { openRegistry } from '../workshop-launch/registry.ts'
import { isLoopbackOrigin, parseManifest } from './manifest.ts'
import { readAnswer, workshopCli } from './observer.ts'
import { Incomplete } from './outcome.ts'

type Instance = Pick<RunView, 'runId' | 'worktreeId' | 'candidateCommit' | 'mode' | 'owner' | 'url' | 'readyAt' | 'current' | 'health' | 'clean'>

/** Demo accounts belong only on an explicit, disposable Workshop started in this checkout. */
export async function demoTarget(root: string, owner: string): Promise<Instance> {
  using registry = openRegistry()
  return requireInstance(await runStatus(registry, root), owner)
}

export function requireInstance(run: Instance | undefined, owner: string): Instance {
  if (!run || run.owner !== owner || !run.current || !run.clean || run.mode !== 'built' || run.health !== 'healthy'
    || !run.readyAt || !isLoopbackOrigin(run.url)) {
    throw new Incomplete('start a clean, built Workshop for the requested demo in this worktree')
  }
  return run
}

/** Uses only a fresh password and the browser-facing urlId, even for a provisional workspace. */
export async function newFixtureSpace(instance: Instance, client = workshopCli) {
  const owner = 'demo' + randomUUID().slice(0, 8)
  const password = randomUUID()
  const run = client({ url: instance.url, owner }, password)
  await run(['create-account', owner])
  const body = await run(['new-workspace', 'get-metadata'])
  const { urlId } = readAnswer(z.object({ urlId: z.string().regex(/^[a-zA-Z0-9_-]{22}$/) }), body, 'workspace URL')
  const manifest = parseManifest({ ...instance, owner, workspace: urlId })
  return { run, manifest, password }
}
