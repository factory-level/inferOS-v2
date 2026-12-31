// Vite+ tasks. Tasks and scripts cannot share a name, so package.json declares neither name.
import { withVitestTask } from '@gadgets/scripts/vitest-task'

export default withVitestTask({
  run: {
    tasks: {
      // A pure type check: the root tsconfig sets `noEmit`.
      build: { command: 'tsc' },
    },
  },
}, 'vitest run')
