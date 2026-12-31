import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { clientNames } from './clients.ts'
import { CannotRun } from './errors.ts'
import { describeSpend } from './handoff.ts'
import { openLedger, withLock } from './ledger.ts'
import { INSIDE_AGENT_TASK, runTask } from './run-task.ts'
import { findGitDirectory } from './worktree.ts'

const USAGE = `usage:
  agent-task run --task <name> --client <claude|codex> (--prompt <text> | --prompt-file <file>)
                 [--attempts 3] [--minutes 30] [--max-tokens <n>] [--max-usd <n>]
                 [--client-arg <arg>]... -- <check> [args...]
  agent-task status --task <name>
  agent-task extend --task <name> --reason <text>
                    [--attempts <n>] [--minutes <n>] [--max-tokens <n>] [--max-usd <n>]

"run" exits with 0 if the check passes, 1 if it stopped with a handoff and 2 if it could not run.
Limits belong to the task and last across runs. "extend" adds to them.`

type Say = (line: string) => void

/** Returns the exit code. */
export async function runAgentTask(args: string[], cwd: string, say: Say): Promise<number> {
  const [name, ...rest] = args
  if (name === 'status') return status(rest, cwd, say)
  if (name !== 'run' && name !== 'extend') throw new CannotRun(USAGE)
  if (process.env[INSIDE_AGENT_TASK] !== undefined) {
    throw new CannotRun('A client running inside an agent task cannot start or extend one. Ask a person.')
  }
  return name === 'run' ? run(rest, cwd, say) : extend(rest, cwd, say)
}

async function run(args: string[], cwd: string, say: Say): Promise<number> {
  const separator = args.indexOf('--')
  const check = separator === -1 ? [] : args.slice(separator + 1)
  if (check.length === 0) throw new CannotRun(`Give the check after "--".\n${USAGE}`)
  const values = parse(args.slice(0, separator))
  const client = clientNames.find((known) => known === values.client)
  if (client === undefined) throw new CannotRun(`--client must be one of: ${clientNames.join(', ')}`)

  if (client === 'codex' && values['max-usd'] !== undefined) {
    say('Codex reports no cost, so --max-usd cannot stop it. Attempts and time still apply; --max-tokens works after each attempt.')
  }

  const cancel = new AbortController()
  const onSignal = () => cancel.abort()
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, onSignal)
  const passed = await runTask({
    cwd,
    task: required(values.task, '--task'),
    client,
    clientArgs: values['client-arg'] ?? [],
    prompt: readPrompt(values.prompt, values['prompt-file']),
    check,
    limits: readLimits(values),
    cancel: cancel.signal,
    say,
  })
  return passed ? 0 : 1
}

function status(args: string[], cwd: string, say: Say): number {
  const values = parse(args)
  const ledger = openLedger(findGitDirectory(cwd), required(values.task, '--task'))
  const task = ledger.load()
  if (!task) throw new CannotRun('There is no such task.')
  say(`Attempts: ${task.attempts.length} of ${task.limits.attempts}`)
  say(`Minutes: ${(task.activeMs / 60_000).toFixed(2)} of ${(task.limits.activeMs / 60_000).toFixed(2)}`)
  say(`Tokens: ${describeSpend(task, 'tokens')}`)
  say(`Cost in USD, as estimated by the client: ${describeSpend(task, 'costUsd')}`)
  say(`State: ${task.stopped ? `stopped (${task.stopped})` : 'not stopped'}`)
  say(`Record: ${ledger.directory}`)
  return 0
}

async function extend(args: string[], cwd: string, say: Say): Promise<number> {
  const values = parse(args)
  const reason = required(values.reason, '--reason')
  const more = readLimits(values)
  const ledger = openLedger(findGitDirectory(cwd), required(values.task, '--task'))
  if (!ledger.load()) throw new CannotRun('There is no such task.')
  await withLock(ledger, () => {
    const task = ledger.load()
    if (!task) throw new CannotRun('There is no such task.')
    const { limits } = task
    limits.attempts += more.attempts ?? 0
    limits.activeMs += more.activeMs ?? 0
    if (more.costUsd !== undefined) limits.costUsd = (limits.costUsd ?? 0) + more.costUsd
    if (more.tokens !== undefined) limits.tokens = (limits.tokens ?? 0) + more.tokens
    task.extensions.push({ at: new Date().toISOString(), reason, change: JSON.stringify(more) })
    task.extendedAfter = task.attempts.length
    task.cancelled = false
    task.stopped = undefined
    ledger.save(task)
    say(`Extended to ${limits.attempts} attempts and ${limits.activeMs / 60_000} minutes in total.`)
  })
  return 0
}

function parse(args: string[]) {
  try {
    return parseArgs({
      args,
      options: {
        task: { type: 'string' },
        client: { type: 'string' },
        'client-arg': { type: 'string', multiple: true },
        prompt: { type: 'string' },
        'prompt-file': { type: 'string' },
        reason: { type: 'string' },
        attempts: { type: 'string' },
        minutes: { type: 'string' },
        'max-tokens': { type: 'string' },
        'max-usd': { type: 'string' },
      },
    }).values
  } catch (error) {
    throw new CannotRun(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`, { cause: error })
  }
}

function readLimits(values: ReturnType<typeof parse>) {
  const attempts = positive('--attempts', values.attempts)
  if (attempts !== undefined && !Number.isInteger(attempts)) throw new CannotRun('--attempts must be a whole number.')
  const minutes = positive('--minutes', values.minutes)
  return {
    attempts,
    activeMs: minutes === undefined ? undefined : minutes * 60_000,
    tokens: positive('--max-tokens', values['max-tokens']),
    costUsd: positive('--max-usd', values['max-usd']),
  }
}

function positive(flag: string, text: string | undefined): number | undefined {
  if (text === undefined) return undefined
  const value = Number(text)
  if (!Number.isFinite(value) || value <= 0) throw new CannotRun(`${flag} must be a positive number.`)
  return value
}

function readPrompt(prompt: string | undefined, file: string | undefined): string {
  if ((prompt === undefined) === (file === undefined)) throw new CannotRun('Give either --prompt or --prompt-file.')
  if (prompt !== undefined) return prompt
  try {
    return readFileSync(file ?? '', 'utf8')
  } catch (error) {
    throw new CannotRun(`Could not read ${file}.`, { cause: error })
  }
}

function required(value: string | undefined, flag: string): string {
  if (!value) throw new CannotRun(`${flag} is required.\n${USAGE}`)
  return value
}
