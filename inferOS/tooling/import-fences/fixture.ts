import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/** A small throwaway repository laid out like this one, for the tests and the demo. */
export interface Fixture {
  root: string
  /** Writes a file, creating its folders. */
  put(path: string, content: string): void
  remove(): void
}

export function createFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'inferos-fences-'))
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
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
  return { root, put, remove: () => rmSync(root, { recursive: true, force: true }) }
}
