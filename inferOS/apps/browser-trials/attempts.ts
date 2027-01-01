/** Where attempts come from: made on the spot, or prepared by an operator. Each is used once. */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { loadRun } from '../workshop-journey/manifest.ts'
import { cliObserver, workshopCli } from '../workshop-journey/observer.ts'
import { Incomplete } from '../workshop-journey/outcome.ts'
import { newFixtureSpace } from '../workshop-journey/prepare.ts'
import { seedFixture } from '../workshop-journey/seed.ts'
import type { Provision } from './session.ts'

export interface Pool {
  provision: Provision
  left(build: 'candidate' | 'base'): number
}

/** A new synthetic user, password, workspace and fixture for every attempt, all on one running Workshop. */
export const freshPool = (instance: Parameters<typeof newFixtureSpace>[0], client = workshopCli): Pool => ({
  left: () => Infinity,
  async provision() {
    const { manifest, password, run } = await newFixtureSpace(instance, client)
    await seedFixture(manifest, run)
    return { manifest, password, observer: cliObserver(manifest, run) }
  },
})

/** Reads `<folder>/candidate/*.json` and `<folder>/base/*.json`, in the order of their names. */
export function loadPool(folder: string, password: string): Pool {
  const read = (build: string) => {
    const path = join(folder, build)
    const names = existsSync(path) ? readdirSync(path).filter((name) => name.endsWith('.json')) : []
    return names.toSorted((left, right) => left.localeCompare(right, 'en', { numeric: true })).map((name) => loadRun(join(path, name)))
  }
  const pool = { candidate: read('candidate'), base: read('base') }
  const all = [...pool.candidate, ...pool.base]
  if (new Set(all.map(({ url, workspace }) => `${url}/${workspace}`)).size !== all.length) {
    throw new Incomplete('two manifests name the same workspace; every attempt needs its own')
  }
  for (const manifests of Object.values(pool)) {
    if (new Set(manifests.map(({ candidateCommit }) => candidateCommit)).size > 1) {
      throw new Incomplete('the manifests in one folder name different commits')
    }
  }
  return {
    left: (build) => pool[build].length,
    async provision({ build }) {
      const manifest = pool[build].shift()
      if (!manifest) throw new Incomplete(`there is no unused ${build} manifest left`)
      return { manifest, password, observer: cliObserver(manifest, workshopCli(manifest, password)) }
    },
  }
}
