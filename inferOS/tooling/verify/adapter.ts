#!/usr/bin/env node
// Gives tools with their own exit codes the pipeline's: 0 pass, 1 violation, 2 could not run.
//   node inferOS/tooling/verify/adapter.ts <name> <base commit>

const ADAPTERS: Record<string, () => Promise<{ check: (root: string, base: string) => Promise<string[]> }>> = {
  types: () => import('./adapters/types.ts'),
  lint: () => import('./adapters/lint.ts'),
  tests: () => import('./adapters/tests.ts'),
  dependencies: () => import('./adapters/dependencies.ts'),
  sources: () => import('./adapters/sources.ts'),
  secrets: () => import('./adapters/secrets.ts'),
}

const [name = '', base] = process.argv.slice(2)
try {
  const load = ADAPTERS[name]
  if (load === undefined || base === undefined) {
    throw new Error(`usage: adapter.ts <${Object.keys(ADAPTERS).join('|')}> <base commit>`)
  }
  const { check } = await load()
  const violations = await check(process.cwd(), base)
  for (const violation of violations) console.error(violation)
  process.exitCode = violations.length === 0 ? 0 : 1
} catch (error) {
  console.error(`${name}: could not run. ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 2
}
