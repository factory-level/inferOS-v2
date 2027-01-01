/** Installs the stand-ins for the `codex` and `claude` programs, and reads back what they were asked to do. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'

export { MODEL } from './client-double-program.ts'

const account = z.enum(['first', 'second', 'signed-out', 'api-key'])
const settings = z.strictObject({
  account: account.default('first'),
  /** Codex only. Claude Code does not report this before a turn. */
  usedPercent: z.number().default(10),
  /** The model the client says it is using, if that is not the one requested. */
  substitute: z.string().optional(),
  /** A host connector that stays on although the adapter switched it off. */
  connectorStaysOn: z.boolean().default(false),
  /** `hold` never answers. `tool` tries a host command first. */
  turn: z.enum(['answer', 'hold', 'tool', 'reroute', 'fail']).default('answer'),
  /** The account in use once a prompt has arrived. */
  accountAfterPrompt: account.optional(),
})
export type DoubleSettings = z.input<typeof settings>

const entry = z.strictObject({
  pid: z.number(), client: z.string(), args: z.array(z.string()), env: z.array(z.string()), cwd: z.string(),
  /** Set for each turn that the client was asked to run. */
  prompt: z.strictObject({ model: z.string(), effort: z.string() }).optional(),
})
export type DoubleEntry = z.infer<typeof entry>

const PROGRAM = pathToFileURL(join(import.meta.dirname, 'client-double-program.ts')).href

/** Puts both stand-ins in a new folder. Use it as the whole PATH, so the installed clients cannot be found. */
export function installDoubles() {
  const root = mkdtempSync(join(tmpdir(), 'client-double-'))
  const bin = join(root, 'bin')
  const home = join(root, 'home')
  const scratch = join(root, 'tmp')
  for (const folder of [bin, home, scratch]) mkdirSync(folder)
  const configure = (next: DoubleSettings) => writeFileSync(join(bin, 'settings.json'), JSON.stringify(settings.parse(next)))
  const reset = () => {
    configure({})
    writeFileSync(join(bin, 'log'), '')
  }
  reset()
  for (const client of ['codex', 'claude']) {
    writeFileSync(join(bin, client), `#!${process.execPath}\nrequire('node:module').enableCompileCache(${JSON.stringify(join(root, 'cache'))})\nimport(${JSON.stringify(PROGRAM)}).then((double) => double.play())\n`, { mode: 0o755 })
  }
  const log = () => readFileSync(join(bin, 'log'), 'utf8').split('\n').filter(Boolean).map((line) => entry.parse(JSON.parse(line)))
  return {
    bin, home, scratch, configure, reset, log,
    prompts: () => log().flatMap(({ client, prompt }) => prompt ? [{ client, ...prompt }] : []),
    remove: () => rmSync(root, { recursive: true, force: true }),
  }
}
