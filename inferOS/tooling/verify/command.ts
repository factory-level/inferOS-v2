import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { parseArgs } from 'node:util'
import { EXIT, runPipeline } from './pipeline.ts'
import { stageEnvironment } from './process.ts'
import { buildReport, formatMarkdown, formatStage, formatVerdict, type Report } from './report.ts'
import { git, repositoryRoot, resolveBase } from './repository.ts'
import { STAGES, type Stage, type StageSet } from './stages.ts'

const COMMAND = 'node inferOS/tooling/verify/cli.ts'
const USAGE = `Usage:
  ${COMMAND} fast [options]         the checks that run after an edit
  ${COMMAND} full [options]         every check, as in CI
  ${COMMAND} stage <id> [--base c]  one check with its own output; not a verdict on the change
  ${COMMAND} list
Options:
  --base <commit>     measure changes from here
  --report <file>     write the result as JSON
  --summary <file>    write the result as Markdown`

/** Runs one set of stages on the checkout at `root`. */
export async function verify(
  root: string, set: StageSet,
  options: {
    stages?: readonly Stage[]
    base?: string | undefined
    signal?: AbortSignal | undefined
    onStage?: (line: string) => void
  } = {},
): Promise<Report> {
  const started = performance.now()
  const base = resolveBase(root, options.base)
  const stages = (options.stages ?? STAGES).filter((stage) => set === 'full' || stage.set === 'fast')
  const commit = git(root, 'rev-parse', 'HEAD').trimEnd()
  const uncommittedChanges = git(root, 'status', '--porcelain') !== ''
  const results = await runPipeline(stages, {
    root,
    context: { set, base },
    concurrency: Math.min(4, availableParallelism()),
    signal: options.signal,
    onResult: (result) => options.onStage?.(formatStage(result)),
  })
  return buildReport({
    set, commit, base, uncommittedChanges, stages: results, milliseconds: Math.round(performance.now() - started),
  })
}

function runOneStage(root: string, id: string | undefined, requestedBase?: string): number {
  const stage = STAGES.find((candidate) => candidate.id === id)
  if (stage === undefined) throw new Error(`choose a stage: ${STAGES.map((each) => each.id).join(', ')}`)
  if ('waitingFor' in stage) throw new Error(`${stage.id} does not exist yet (${stage.waitingFor})`)
  const command = stage.command({ set: 'full', base: resolveBase(root, requestedBase) })
  const { status, error } = spawnSync(process.execPath, command, {
    cwd: root, env: stageEnvironment(), stdio: 'inherit', timeout: stage.timeoutSeconds * 1000,
  })
  if (error) throw error
  return status ?? EXIT.incomplete
}

/** Runs the command line and returns the exit code: 0 passed, 1 violation, 2 no verdict. */
export async function main(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { base: { type: 'string' }, report: { type: 'string' }, summary: { type: 'string' } },
  })
  const [action, id, ...rest] = positionals
  if (rest.length > 0 || (id !== undefined && action !== 'stage')) throw new Error(USAGE)
  if (action === 'list') {
    for (const stage of STAGES) {
      const note = 'waitingFor' in stage ? `  waiting for ${stage.waitingFor}` : ''
      console.log(`${stage.id.padEnd(17)}${stage.set}  inferOS-workflow-${stage.law}${note}`)
    }
    return EXIT.passed
  }
  const root = repositoryRoot(process.cwd())
  if (action === 'stage') return runOneStage(root, id, values.base)
  if (action !== 'fast' && action !== 'full') throw new Error(USAGE)

  // Stages run in their own process groups, so Ctrl-C reaches only us.
  const stop = new AbortController()
  for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => stop.abort())
  const report = await verify(root, action, {
    base: values.base, signal: stop.signal, onStage: (line) => console.log(line),
  })
  console.log(`\n${formatVerdict(report)}`)
  if (values.report !== undefined) writeFileSync(values.report, `${JSON.stringify(report, null, 2)}\n`)
  if (values.summary !== undefined) writeFileSync(values.summary, formatMarkdown(report))
  return EXIT[report.status]
}
