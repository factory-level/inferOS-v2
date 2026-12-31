import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isCrash, readFindings, readNotes, readReason } from './findings.ts'
import { type ProcessResult, runNode } from './process.ts'
import type { ReadyStage, Stage, StageContext } from './stages.ts'

/** What an exit code says. Only `passed` lets work continue. */
export const EXIT = { passed: 0, failed: 1, incomplete: 2 } as const

export type Status = keyof typeof EXIT

export interface StageResult {
  id: string
  /** The rule's full ID, as in inferOS/README.md. */
  rule: string
  status: Status
  /** Null when no process finished on its own. */
  exitCode: number | null
  milliseconds: number
  /** Scrubbed lines that say what is wrong. Empty when it passed. */
  findings: string[]
  /** Scrubbed lines a person should see although the stage passed. */
  notes: string[]
  omittedFindings: number
}

export interface RunOptions {
  root: string
  context: StageContext
  concurrency: number
  signal?: AbortSignal | undefined
  onResult?: ((result: StageResult) => void) | undefined
}

const isReady = (stage: Stage): stage is ReadyStage => 'command' in stage

/** One violation fails the run. Without one, any stage lacking a verdict leaves it incomplete. */
export function overallStatus(results: readonly StageResult[]): Status {
  if (results.some(({ status }) => status === 'failed')) return 'failed'
  if (results.length === 0 || results.some(({ status }) => status !== 'passed')) return 'incomplete'
  return 'passed'
}

type Reading = Pick<StageResult, 'status' | 'findings' | 'notes' | 'omittedFindings'>

const noVerdict = (reason: string): Reading =>
  ({ status: 'incomplete', findings: [reason], notes: [], omittedFindings: 0 })

function readResult(result: ProcessResult, timeoutSeconds: number): Reading {
  if (result.timedOut) return noVerdict(`stopped after ${timeoutSeconds} seconds`)
  if (result.code === EXIT.passed) {
    return { status: 'passed', findings: [], notes: readNotes(result.output), omittedFindings: 0 }
  }
  if (result.code === EXIT.failed && isCrash(result.output)) {
    return noVerdict(`it crashed: ${readReason(result.output)}`)
  }
  if (result.code === EXIT.failed) {
    const { findings, omitted } = readFindings(result.output)
    return { status: 'failed', findings, notes: [], omittedFindings: omitted }
  }
  const ending = result.code === null ? 'it was killed' : `exit ${result.code}`
  return noVerdict(`${ending}: ${readReason(result.output)}`)
}

async function runStage(stage: Stage, { root, context, signal }: RunOptions): Promise<StageResult> {
  const base = {
    id: stage.id, rule: `inferOS-workflow-${stage.law}`, exitCode: null, milliseconds: 0,
  }
  const incomplete = (reason: string): StageResult => ({ ...base, ...noVerdict(reason) })
  if (!isReady(stage)) return incomplete(`this check does not exist yet (${stage.waitingFor})`)
  const command = stage.command(context)
  // Node exits with 1 for a missing script, which would read as a violation.
  if (!existsSync(join(root, command[0]))) return incomplete(`${command[0]} is missing`)
  try {
    const result = await runNode(command, {
      cwd: root, timeoutMilliseconds: stage.timeoutSeconds * 1000, signal,
    })
    if (signal?.aborted) return incomplete('stopped before it finished')
    return {
      ...base, ...readResult(result, stage.timeoutSeconds),
      exitCode: result.code, milliseconds: result.milliseconds,
    }
  } catch (error) {
    return incomplete(`could not start: ${readReason(String(error))}`)
  }
}

/** Runs every stage, whatever the others say, and returns one result per stage in the given order. */
export async function runPipeline(stages: readonly Stage[], options: RunOptions): Promise<StageResult[]> {
  const results = new Map<Stage, StageResult>()
  const queue = stages.values()
  const worker = async () => {
    for (const stage of queue) {
      const result = await runStage(stage, options)
      results.set(stage, result)
      options.onResult?.(result)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency) }, worker))
  return stages.flatMap((stage) => results.get(stage) ?? [])
}
