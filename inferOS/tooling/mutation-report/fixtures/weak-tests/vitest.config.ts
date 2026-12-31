import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['tooling/mutation-report/fixtures/weak-tests/*.fixture.ts'], environment: 'node' },
})
