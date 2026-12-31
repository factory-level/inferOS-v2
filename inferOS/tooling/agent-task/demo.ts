#!/usr/bin/env node
// Shows each acceptance criterion of FAC-506 in a throwaway repository. Exits with 0 only if every
// expectation held. All scenarios but `live` use fake clients and call no model.

import { isAlive } from './process.ts'
import { CHECK, createProject, runArgs, waitFor, type Project } from './fixtures/project.ts'

const project = createProject()
let failed = false

const scenarios: Record<string, () => Promise<void>> = {
  'permanent-failure': async () => {
    await show('A client that is always wrong, with 3 attempts', project.start(runArgs('claude'), { env: project.env({ behaviour: 'wrong' }), print: true }).result, 1)
    expectLaunches(3)
    await show('The same task again', project.start(runArgs('claude'), { env: project.env({ behaviour: 'wrong' }), print: true }).result, 1)
    expectLaunches(3)
  },
  'transient-failure': async () => {
    await show('A client that crashes once and then fixes the problem', project.start(runArgs('codex'), { env: project.env({ behaviour: 'crash-once' }), print: true }).result, 0)
    expectLaunches(2)
  },
  restart: async () => {
    const first = project.start(runArgs('claude', '--attempts', '2'), { env: project.env({ behaviour: 'hang' }), print: true })
    await waitFor(() => project.hanging().length === 1, 'the client')
    first.child.kill('SIGKILL')
    await first.result
    say('Killed the runner during attempt 1. Now discarding the whole worktree and starting it again')
    await clientGone()
    project.discardAndRestart()
    await show('The same task in its new worktree', project.start(runArgs('claude'), {
      env: project.env({ behaviour: 'wrong' }), print: true,
    }).result, 1)
    expectLaunches(2)
  },
  cancel: async () => {
    const first = project.start(runArgs('codex'), { env: project.env({ behaviour: 'hang' }), print: true })
    await waitFor(() => project.hanging().length === 1, 'the client')
    first.child.kill('SIGINT')
    await show('Cancelled during attempt 1', first.result, 1)
    await clientGone()
    await show('The same task again', project.start(runArgs('codex'), { env: project.env({ behaviour: 'fix' }), print: true }).result, 1)
    expectLaunches(1)
  },
  handoff: async () => {
    for (const client of ['claude', 'codex'] as const) {
      const own = createProject()
      try {
        await show(`${client} without usage data`, own.start(runArgs(client), { env: own.env({ behaviour: 'wrong', usage: 'none' }), print: true }).result, 1)
        checkHandoff(own)
      } finally {
        own.remove()
      }
    }
  },
  live: async () => {
    const client = process.argv[3]
    if (client !== 'claude' && client !== 'codex') throw new Error('Use: demo.ts live <claude|codex>')
    const ownSettings = client === 'claude' ? ['--no-session-persistence'] : ['--ephemeral', '--ignore-user-config']
    const clientArgs = ownSettings.map((arg) => `--client-arg=${arg}`)
    const print = true

    const repaired = createProject()
    try {
      const args = [
        'run', '--task', 'demo', '--client', client, '--attempts', '2', '--minutes', '5', ...clientArgs,
        '--prompt', 'Replace the whole content of answer.txt with the word: right', '--', ...CHECK,
      ]
      await show(`The real ${client} repairs the fixture`, repaired.start(args, { print }).result, 0)
      await show('What it reported', repaired.start(['status', '--task', 'demo'], { print }).result, 0)
    } finally {
      repaired.remove()
    }

    // Killed before it can report usage, which is the hardest case for a handoff.
    const args = [
      'run', '--task', 'demo', '--client', client, '--attempts', '1', '--minutes', '0.75', ...clientArgs,
      '--prompt', 'First replace the content of answer.txt with the word "started". Then write a new 1500-word story about a lighthouse to story.txt, and keep replacing it with a longer version until you are stopped.',
      '--', 'node', '-e', 'console.error("this check always fails"); process.exit(1)',
    ]
    await show(`The real ${client}, killed at its time limit`, project.start(args, { print }).result, 1)
    checkHandoff(project)
  },
}

const name = process.argv[2] ?? ''
const scenario = scenarios[name]
try {
  if (!scenario) {
    console.error(`usage: demo.ts <${Object.keys(scenarios).join('|')}>`)
    process.exitCode = 2
  } else {
    await scenario()
    say(failed ? 'FAIL' : 'PASS')
    process.exitCode = failed ? 1 : 0
  }
} catch (error) {
  console.error(error)
  process.exitCode = 2
} finally {
  project.remove()
}

async function show(title: string, result: Promise<{ code: number | null }>, expectedCode: number): Promise<void> {
  say(title)
  const { code } = await result
  expect(`exit code ${code}`, code === expectedCode)
}

async function clientGone(): Promise<void> {
  await waitFor(() => !project.hanging().some(isAlive), 'the client to end')
  expect('the client is gone', true)
}

function expectLaunches(expected: number): void {
  const actual = project.launches().length
  expect(`${actual} client launches in total`, actual === expected)
}

function checkHandoff(from: Project): void {
  const handoff = from.handoff('demo')
  console.log(handoff.replaceAll(/^(?=.)/gm, '  | '))
  expect('usage is unknown', handoff.includes('Tokens: unknown'))
  expect('it has the next decision, the last errors and the last change',
    ['**Next decision:**', '## Last errors', '## Last change'].every((part) => handoff.includes(part)))
  expect(`it is bounded: ${handoff.length} characters`, handoff.length < 20_000)
}

function expect(what: string, held: boolean): void {
  if (!held) failed = true
  console.log(`  ${held ? 'ok' : 'NOT OK'}: ${what}`)
}

function say(line: string): void {
  console.log(`\n== ${line}`)
}
