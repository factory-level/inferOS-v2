import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const INFEROS = join(import.meta.dirname, '../..')
export const FORM = 'apps/draft-form'

/** A throwaway copy of the draft form, and the real command run against it. */
export function createFixture() {
  const base = mkdtempSync(join(tmpdir(), 'regenerate-'))
  const root = join(base, 'inferOS')
  cpSync(join(INFEROS, FORM), join(root, FORM), { recursive: true })
  const at = (path: string) => join(root, FORM, path)

  return {
    base,
    at,
    read: (path: string) => readFileSync(at(path), 'utf8'),
    write: (path: string, text: string) => writeFileSync(at(path), text),
    replace(path: string, from: string, to: string) {
      const text = readFileSync(at(path), 'utf8')
      if (!text.includes(from)) throw new Error(`${path} does not contain ${from}`)
      writeFileSync(at(path), text.replace(from, () => to))
    },
    run(...args: string[]) {
      const rootArgs = args[0] === 'record' ? [] : ['--root', root]
      const cli = join(import.meta.dirname, 'cli.ts')
      const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args, ...rootArgs], { encoding: 'utf8' })
      return { status, output: `${stdout}${stderr}` }
    },
    remove: () => rmSync(base, { recursive: true }),
  }
}

export type Fixture = ReturnType<typeof createFixture>

/** Different code for the same prompt. It behaves the same, as another model run might. */
export const EQUIVALENT_TITLE = `export function suggestTitle(body: string): string {
  for (const line of body.split('\\n')) {
    const title = line.trim()
    if (title !== '') return title.substring(0, 60)
  }
  return 'Untitled'
}
`
