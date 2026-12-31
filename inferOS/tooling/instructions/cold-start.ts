#!/usr/bin/env node

// Asks a fresh client where the rules are, and marks its answer (law 09):
//   node inferOS/tooling/instructions/cold-start.ts <claude|codex> [start folder]
// It starts one read-only session on your own subscription, without your personal settings.
// Exits 0 if the answer is complete, 1 if something is missing, 2 if it could not run.

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { markAnswer, QUESTIONS } from './answers.ts'
import { GUIDE, guideCommands } from './rules.ts'

const CLIENTS: Record<string, readonly string[]> = {
  claude: [
    '-p', QUESTIONS, '--tools', 'Read,Grep,Glob', '--setting-sources', 'project', '--strict-mcp-config',
    '--no-session-persistence',
  ],
  codex: ['exec', '--sandbox', 'read-only', '--ignore-user-config', '--ephemeral', QUESTIONS],
}
const TIME_LIMIT_MINUTES = 10

try {
  const [client = '', folder = '.'] = process.argv.slice(2)
  const args = CLIENTS[client]
  if (args === undefined) throw new Error('usage: cold-start.ts <claude|codex> [start folder]')
  const commands = guideCommands(readFileSync(GUIDE, 'utf8')).fork

  const run = spawnSync(client, args, {
    cwd: resolve(folder),
    encoding: 'utf8',
    // Codex waits for more input unless stdin is closed, and prints its progress on stderr.
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: TIME_LIMIT_MINUTES * 60_000,
    env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' },
  })
  if (run.error) throw run.error
  if (run.status !== 0) throw new Error(`${client} exited with ${run.status ?? run.signal}: ${run.stderr.slice(-500)}`)

  console.log(run.stdout.trim())
  console.log()
  const marks = markAnswer(run.stdout, commands)
  for (const { label, missing } of marks) {
    console.log(missing.length === 0 ? `found    ${label}` : `MISSING  ${label}: ${missing.join(', ')}`)
  }
  const complete = marks.every(({ missing }) => missing.length === 0)
  console.log(complete ? 'Cold start: pass' : 'Cold start: FAIL')
  process.exitCode = complete ? 0 : 1
} catch (error) {
  console.error('Cold start: could not run.', error instanceof Error ? error.message : error)
  process.exitCode = 2
}
