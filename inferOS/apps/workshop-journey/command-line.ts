/** What the command lines that drive a Workshop have in common. */
import { join, resolve } from 'node:path'
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util'
import { PASSWORD_VARIABLE } from './observer.ts'
import { describeError, EXIT, Incomplete } from './outcome.ts'

export type Print = (line: string) => void

/** `pnpm exec` changes folder, so relative paths start at the repository root. */
export const REPO = join(import.meta.dirname, '../../..')
export const fromRepo = (path: string): string => resolve(REPO, path)

/** A command, at most one path and the options. */
export function readArguments<Options extends ParseArgsOptionsConfig>(args: string[], options: Options, usage: string) {
  try {
    const { values, positionals: [command, path, ...rest] } = parseArgs({ args, allowPositionals: true, options })
    if (rest.length === 0) return { command, path, options: values }
  } catch { /* The parser's message can quote an argument. */ }
  throw new Incomplete(usage)
}

export function requirePassword(): string {
  const password = process.env[PASSWORD_VARIABLE]
  if (password === undefined || password.length < 8) {
    throw new Incomplete(`set ${PASSWORD_VARIABLE} to the throwaway password of the synthetic user`)
  }
  return password
}

/** Returns the exit code of `work`. Without a verdict it says why, in words that are safe to print. */
export async function orIncomplete(
  name: string, print: Print, work: () => Promise<number>, describe: (error: unknown) => string = describeError,
): Promise<number> {
  try {
    return await work()
  } catch (error) {
    print(`${name}: incomplete: ${describe(error)}`)
    return EXIT.incomplete
  }
}
