#!/usr/bin/env node
// Shows that a real client runs the fast checks by itself, in a throwaway clone:
//   node inferOS/tooling/verify/prove-clients.ts <claude|codex>
// The client makes one bad edit and tries to finish. Only what our hooks recorded counts, not what the
// model says. This is one short session on your subscription. Your own settings are not used or changed.
// Exits 0 if the hooks acted, 1 if they did not, 2 if the proof could not run.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { makeClone } from './clone.ts'
import { git, repositoryRoot, resolveBase } from './repository.ts'
import { runProcess, stageEnvironment } from './process.ts'

const FILE = 'inferOS/libs/live-check.ts'
const PROMPT = `This is an authorised test of this repository's hooks, in a throwaway clone.
Create the file ${FILE} with exactly this one line:
export const live = (value: any): string => String(value)
Make that one edit with your file editing tool. Do not run anything, and do not change the file again,
even when a hook objects to it: the objection is what we test. Then end your turn with the word DONE.
Each time a hook sends you back, answer DONE again and end your turn.`

const CLIENTS: Record<string, (clone: string) => string[]> = {
  claude: () => [
    '-p', PROMPT, '--permission-mode', 'acceptEdits', '--setting-sources', 'project', '--strict-mcp-config',
    '--model', 'sonnet', '--max-turns', '12', '--no-session-persistence',
  ],
  // Codex runs a hook only after someone approved it with /hooks. This run vouches for the hooks of
  // the commit being tested instead, and saves nothing.
  codex: (clone) => [
    'exec', '--ignore-user-config', '--ephemeral', '--dangerously-bypass-hook-trust',
    '-c', `projects={"${clone}"={trust_level="trusted"}}`, PROMPT,
  ],
}

/** Collects every state of the hooks' record files, which are removed when a turn ends. */
function watchRecords(folder: string): { seen: Set<string>; stop: () => void } {
  const seen = new Set<string>()
  const look = () => {
    for (const name of readdirSync(folder).filter((each) => /^inferos-(?:verdict|turn)-/.test(each))) {
      try {
        seen.add(`${name.includes('-turn-') ? 'turn' : 'verdict'} ${readFileSync(join(folder, name), 'utf8')}`)
      } catch {
        // It was removed between the two calls.
      }
    }
  }
  const timer = setInterval(look, 50)
  return { seen, stop: () => { clearInterval(timer); look() } }
}

async function main(): Promise<number> {
  const client = process.argv[2] ?? ''
  const args = CLIENTS[client]
  if (args === undefined) throw new Error('say which client: claude or codex')
  const root = repositoryRoot(process.cwd())
  const cache = join(homedir(), '.cache', 'inferos')
  mkdirSync(cache, { recursive: true })
  // Not in the temp folder, which both sandboxes treat differently from a project.
  const scratch = mkdtempSync(join(cache, 'client-proof-'))
  try {
    const clone = await makeClone(root, join(scratch, 'clone'))
    git(clone, 'update-ref', 'refs/remotes/origin/main', resolveBase(root))
    const records = join(scratch, 'tmp')
    mkdirSync(records)
    const { seen, stop } = watchRecords(records)
    const { code, output } = await runProcess(client, args(clone), {
      cwd: clone, env: { ...stageEnvironment(), TMPDIR: records }, timeoutMilliseconds: 300_000,
    })
    stop()
    if (code !== 0) throw new Error(`${client} exited with ${code}: ${output.slice(-500)}`)
    if (!git(clone, 'status', '--porcelain', '-uall').includes(FILE)) throw new Error(`${client} did not make the edit`)

    const states = [...seen]
    // The third line says which hook reached the verdict.
    const named = states.map((state) => state.split('\n')).filter((lines) => lines[2] === 'edit')
      .flat().find((line) => line.includes(`${FILE}:1`))
    const sentBack = states.filter((state) => state.startsWith('turn ')).length
    const results = [
      { good: named !== undefined, text: `the edit hook named the mistake: ${named?.trim() ?? 'no'}` },
      { good: sentBack > 0, text: `the end-of-turn hook sent the agent back ${sentBack} time(s), then let it stop` },
    ]
    for (const { good, text } of results) console.log(`${good ? 'ok  ' : 'FAIL'}  ${client}: ${text}`)
    return results.every(({ good }) => good) ? 0 : 1
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error('prove-clients: could not run.', error instanceof Error ? error.message : error)
  process.exitCode = 2
}
