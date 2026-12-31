import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { stageEnvironment } from '../verify/process.ts'

export interface Outcome {
  /** Null when a signal ended the command, for example at its time limit. */
  code: number | null
  /** Everything printed to stdout and stderr. */
  output: string
  seconds: number
}

export interface ExecuteOptions {
  cwd: string
  env?: NodeJS.ProcessEnv
  input?: string
  minutes?: number
  onLine?: (line: string) => void
}

/** Runs a command, passes on each line as it is printed, and never throws for a bad exit code. */
export async function execute(argv: readonly string[], options: ExecuteOptions): Promise<Outcome> {
  const [program = '', ...args] = argv
  const started = performance.now()
  const child = spawn(program === 'node' ? process.execPath : program, args, {
    cwd: options.cwd,
    env: { ...stageEnvironment(), ...options.env },
    timeout: (options.minutes ?? 60) * 60_000,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const lines: string[] = []
  const readers = [child.stdout, child.stderr].map(async (stream) => {
    for await (const line of createInterface({ input: stream })) {
      lines.push(line)
      options.onLine?.(line)
    }
  })
  // A command that never reads its input closes the pipe early, which is fine.
  child.stdin.on('error', () => {})
  child.stdin.end(options.input ?? '')
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  await Promise.all(readers)
  return { code, output: lines.join('\n'), seconds: (performance.now() - started) / 1000 }
}
