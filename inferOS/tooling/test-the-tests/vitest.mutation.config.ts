import { defineConfig } from 'vitest/config'

/**
 * Picks the tests that judge a mutant. Stryker's own `testFiles` option would do it too, but then
 * Stryker 10.3 turns on changes to module-level code after the module has loaded, so they all survive.
 */
export default defineConfig({
  test: { include: ['tooling/test-the-tests/drafts.property.test.ts'], environment: 'node' },
})
