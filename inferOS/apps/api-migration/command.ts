import { join, relative, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { applyPlan, planMigration } from '../../infra/api-migration/migrate.ts'
import type { Finding } from '../../infra/api-migration/project.ts'
import { loadRecords, type MigrationRecord } from '../../infra/api-migration/record.ts'
import { findRetiredUses } from '../../infra/api-migration/retired-uses.ts'

const NAME = 'api-migration'
const USAGE = 'usage: cli.ts <plan|apply|check> [--project <folder with a tsconfig.json>]'

type Print = (line: string) => void

/**
 * Runs one command for every record and returns its exit code: 0 for a pass, 1 when something blocks and
 * 2 when there is no verdict.
 */
export function runCommand(args: string[], print: Print): number {
  try {
    const { positionals: [command, ...rest], values } = parseArgs({
      args, allowPositionals: true, options: { project: { type: 'string', default: join(import.meta.dirname, '../..') } },
    })
    if (rest.length > 0) throw new Error(USAGE)
    const records = loadRecords()
    if (records.length === 0) throw new Error('no retired API is recorded, so nothing was checked')
    switch (command) {
      case 'check': return check(values.project, records, print)
      case 'plan':
      case 'apply': return migrate(values.project, records, command === 'apply', print)
      default: throw new Error(USAGE)
    }
  } catch (error) {
    print(`${NAME}: incomplete, ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
}

function check(root: string, records: MigrationRecord[], print: Print): number {
  const findings = findRetiredUses(root, records)
  // From the repository root when run there, as the other checks print their paths.
  const folder = relative(process.cwd(), root).split(sep).join('/')
  const prefix = folder === '' || folder.startsWith('..') ? '' : `${folder}/`
  for (const finding of findings) print(`${prefix}${describe(finding)}`)
  print(`${NAME}: ${findings.length === 0 ? 'passed' : 'failed'}, ${records.length} retired API(s), ${findings.length} use(s)`)
  return findings.length === 0 ? 0 : 1
}

function migrate(root: string, records: MigrationRecord[], write: boolean, print: Print): number {
  const plan = planMigration(root, ...records)
  const { changes, removals, blockers, notes } = plan
  const blocked = blockers.length > 0
  const will = write && !blocked ? '' : 'would '
  if (write && !blocked) applyPlan(root, plan)

  for (const record of records) print(`${record.legacy.name} -> ${record.replacement.name}`)
  for (const { file, lines } of changes) print(`  ${will}change ${file}, lines ${lines.join(', ')}`)
  for (const { file } of removals) print(`  ${will}delete ${file}`)
  for (const finding of blockers) print(`  blocks: ${describe(finding)}`)
  for (const finding of notes) print(`  judge: ${describe(finding)}`)
  if (blocked) print(`${NAME}: failed, ${blockers.length} blocking, nothing was written`)
  else if (write) print(`${NAME}: passed, ${changes.length} changed, ${removals.length} deleted`)
  else print(`${NAME}: passed, ${changes.length} to change, ${removals.length} to delete, 0 blocking`)
  return blocked ? 1 : 0
}

const describe = ({ file, line, rule, message }: Finding): string => `${file}:${line} ${rule}: ${message}`
