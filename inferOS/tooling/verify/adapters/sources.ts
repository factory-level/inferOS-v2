import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const REGISTRY = 'https://registry.npmjs.org/'
const WORKFLOWS = '.github/workflows'

/** Finds packages the lockfile fetches from anywhere but the public npm registry. */
export function findForeignPackages(lockfile: string): string[] {
  return lockfile.split('\n').flatMap((line, index) => {
    const tarball = /\btarball: ['"]?([^\s,'"}]+)/.exec(line)?.[1]
    const foreign = (tarball !== undefined && !tarball.startsWith(REGISTRY)) || /\btype: git\b/.test(line)
    return foreign ? [`pnpm-lock.yaml:${index + 1} fetches a package from outside ${REGISTRY}`] : []
  })
}

/** Finds actions named by a tag or branch, which their owner can move to other code. */
export function findUnpinnedActions(file: string, workflow: string): string[] {
  return workflow.split('\n').flatMap((line, index) => {
    const action = /^\s*(?:-\s+)?uses:\s*['"]?([^\s'"#]+)/.exec(line)?.[1]
    if (action === undefined || action.startsWith('./') || /@[0-9a-f]{40}$/.test(action)) return []
    return [`${file}:${index + 1} pins ${action} to something other than a full commit SHA`]
  })
}

export async function check(root: string): Promise<string[]> {
  const workflows = readdirSync(join(root, WORKFLOWS)).filter((name) => /^inferOS-.*\.ya?ml$/.test(name))
  // At least the one that runs this check in CI.
  if (workflows.length === 0) throw new Error(`no inferOS workflow found in ${WORKFLOWS}`)
  return [
    ...findForeignPackages(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')),
    ...workflows.flatMap((name) =>
      findUnpinnedActions(`${WORKFLOWS}/${name}`, readFileSync(join(root, WORKFLOWS, name), 'utf8'))),
  ]
}
