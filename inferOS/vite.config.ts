/**
 * Vite+ tasks. There is no `test` task on purpose: upstream's CI would run it in one job with its own
 * browser tests. inferOS-workflow-11-one-pipeline runs our tests on every pull request instead.
 */
export default {
  run: {
    tasks: {
      // A pure type check: the root tsconfig sets `noEmit`.
      build: { command: 'tsc' },
    },
  },
}
