import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'

const OUTSIDE = 'name a file inside the project; upstream and shared APIs need human review'
const file = z.string().min(1).refine((path) => !/^(?:\/|[a-z]:)|\\|(?:^|\/)\.\.(?:\/|$)/i.test(path), OUTSIDE)
const example = file.refine((path) => /\.mdx?$/.test(path), 'name a Markdown example')
const source = file.refine((path) => /(?<!\.d)\.ts$/.test(path), 'name a .ts file')
const identifier = z.string().regex(/^[A-Za-z_$][\w$]*$/)

const schema = z.strictObject({
  reason: z.string().trim().min(1),
  /** The function that goes away. Its file is deleted, so it may export nothing else. */
  legacy: z.strictObject({ file: source, name: identifier }),
  /** The function that takes one object. `parameters` names the old positional arguments, in order. */
  replacement: z.strictObject({ file: source, name: identifier, parameters: z.array(identifier).min(1) }),
  /** Stale examples to delete with it. */
  alsoRemove: z.array(example),
})

/** One retired function and what replaced it. Paths are relative to the project folder. */
export type MigrationRecord = z.infer<typeof schema>

/** Reads a record, or throws with what is wrong with it. */
export function parseRecord(text: string): MigrationRecord {
  const result = schema.safeParse(JSON.parse(text))
  if (!result.success) throw new Error(`the migration record is not valid: ${z.prettifyError(result.error)}`)
  return result.data
}

/** Every record in `retired/`. They stay there after the migration, so that new uses are noticed. */
export function loadRecords(): MigrationRecord[] {
  const folder = join(import.meta.dirname, 'retired')
  return globSync('*.json', { cwd: folder }).toSorted().map((name) => parseRecord(readFileSync(join(folder, name), 'utf8')))
}

/** What to write instead of the retired call. */
export const hint = ({ legacy, replacement }: MigrationRecord): string =>
  `${legacy.name} was retired: call ${replacement.name}({ ${replacement.parameters.join(', ')} }) from ${replacement.file}`
