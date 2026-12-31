import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{apps,infra,domains,libs,tooling}/**/*.test.ts'],
    environment: 'node',
  },
})
