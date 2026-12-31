// node inferOS/tooling/regenerate/cli.ts [--check] [--root <folder>]
// node inferOS/tooling/regenerate/cli.ts record <manifest> <output> --revision <model revision>
// Rewrites the generated files, or with --check only compares them.
// Exits 0 when they match their sources, 1 on a violation, 2 when it could not run.
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { processOutputs, recordOutput } from './outputs.ts'

const LAW = 'inferOS-workflow-06-regenerate'

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      check: { type: 'boolean', default: false },
      root: { type: 'string', default: join(import.meta.dirname, '../..') },
      revision: { type: 'string' },
    },
  })

  if (positionals.length > 0) {
    const [command, manifestPath, output, ...extra] = positionals
    if (command !== 'record' || !manifestPath || !output || extra.length > 0 || !values.revision || values.check) {
      throw new Error('usage: cli.ts record <manifest> <output> --revision <model revision>')
    }
    const problems = await recordOutput(resolve(manifestPath), output, values.revision)
    for (const problem of problems) console.error(`${output}: ${problem} [${LAW}]`)
    if (problems.length === 0) console.log(`${LAW}: recorded ${output}`)
    return problems.length > 0 ? 1 : 0
  }

  const { outputs, written, problems } = await processOutputs(resolve(values.root), { write: !values.check })
  for (const file of written) console.log(`wrote ${file}`)
  for (const { file, message } of problems) console.error(`${file}: ${message} [${LAW}]`)
  console.log(`${LAW}: ${outputs} generated files, ${problems.length} violations`)
  return problems.length > 0 ? 1 : 0
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(`${LAW}: could not run:`, error instanceof Error ? error.message : error)
  process.exitCode = 2
}
