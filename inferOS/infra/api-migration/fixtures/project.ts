import { execFileSync } from 'node:child_process'
import { cpSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const REPLACEMENT = 'libs/money-fixture/format-money.ts'

const TSCONFIG = {
  compilerOptions: {
    target: 'es2024', lib: ['es2024'], module: 'nodenext', moduleResolution: 'nodenext', strict: true,
    exactOptionalPropertyTypes: true, noUncheckedIndexedAccess: true, allowImportingTsExtensions: true,
    verbatimModuleSyntax: true, noEmit: true, types: [],
  },
  include: ['apps', 'libs'],
}

/** Files by path from the project folder. */
export type Files = Record<string, string>

/** The golden files of one state. They end in `.txt` so that no tool or agent takes them for live code. */
export function golden(state: 'before' | 'after'): Files {
  const folder = join(import.meta.dirname, state)
  return Object.fromEntries(globSync('**/*.txt', { cwd: folder }).toSorted()
    .map((file) => [file.replace(/\.txt$/, ''), readFileSync(join(folder, file), 'utf8')]))
}

/** A throwaway project that holds `files` and the real replacement API. */
export function createProject(files: Files) {
  const root = mkdtempSync(join(tmpdir(), 'inferos-api-migration-'))
  const put = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  put('tsconfig.json', JSON.stringify(TSCONFIG))
  put('package.json', '{ "type": "module" }')
  cpSync(join(import.meta.dirname, '../../..', REPLACEMENT), join(root, REPLACEMENT))
  for (const [path, text] of Object.entries(files)) put(path, text)
  return {
    root,
    put,
    /** Every file but the settings and the replacement. */
    read: (): Files => Object.fromEntries(globSync('{apps,libs}/**/*.*', { cwd: root }).toSorted()
      .filter((path) => path !== REPLACEMENT).map((path) => [path, readFileSync(join(root, path), 'utf8')])),
    /** Loads one file with Node and returns its exports as JSON. Throws when it does not load. */
    run: (path: string): string => execFileSync(
      process.execPath, ['--input-type=module', '--eval', `import * as all from './${path}'\nconsole.log(JSON.stringify(all))`],
      { cwd: root, encoding: 'utf8', stdio: 'pipe' }),
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
}
