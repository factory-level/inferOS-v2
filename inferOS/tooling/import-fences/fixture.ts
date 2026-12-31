import { execFileSync } from 'node:child_process'
import { createTemporaryFolder, type TemporaryFolder } from '../shared/files.ts'

/** A small throwaway repository laid out like this one, for the tests and the demo. */
export type Fixture = TemporaryFolder

export function createFixture(): Fixture {
  const fixture = createTemporaryFolder('inferos-fences-')
  const { root, put } = fixture
  execFileSync('git', ['init', '-q', root])
  put('packages/shared/package.json', '{ "name": "@gadgets/shared", "exports": { "./api": "./src/api.ts" } }')
  put('packages/shared/src/api.ts', 'export const api = 1\n')
  put('packages/kernel/package.json', '{ "name": "@gadgets/kernel" }')
  put('packages/kernel/src/index.ts', 'export const kernel = 1\n')
  put('inferOS/package.json', '{ "name": "@inferos/core", "imports": { "#infra/*": "./infra/*", "#libs/*": "./libs/*" } }')
  put('inferOS/tsconfig.json', '{ "compilerOptions": { "strict": true } }')
  put('inferOS/libs/text.ts', 'export const text = 1\n')
  put('inferOS/domains/notes.ts', "import { text } from '../libs/text.ts'\nexport const notes = text\n")
  put('inferOS/infra/store.ts', "import { api } from '@gadgets/shared/api'\nexport const store = api\n")
  return fixture
}
