import { join, resolve } from 'node:path'
import { describe, it } from 'vitest'
import { RuleTester } from 'vite-plus/lint/plugins-dev'
import plugin from './plugin.ts'

RuleTester.describe = describe
RuleTester.it = it

const filename = join(resolve(import.meta.dirname, '../../..'), 'inferOS/domains/example.ts')
const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' }, sourceType: 'module' } })

tester.run('import-fences', plugin.rules['import-fences'], {
  valid: [{ filename, code: "import { z } from 'zod'\nexport { z }" }],
  invalid: [
    { filename, code: "import '../infra/store.ts'", errors: [{ messageId: 'broken' }] },
    { filename, code: "import '@gadgets/workshop-shared/api'", errors: [{ messageId: 'broken' }] },
  ],
})
