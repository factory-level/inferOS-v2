import { defineConfig } from 'vitest/config'
import { criticalDomain } from '../critical-domains/registry.ts'

/**
 * Picks the tests that judge a mutant: those of the domain that mutation-report/cli.ts names. Stryker's
 * own `testFiles` option would do it too, but then Stryker 10.3 turns on changes to module-level code
 * after the module has loaded, so they all survive.
 */
export default defineConfig({
  test: { include: [...criticalDomain(process.env['INFEROS_MUTATION_DOMAIN'] ?? '').propertyTests], environment: 'node' },
})
