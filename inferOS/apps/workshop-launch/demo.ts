// node inferOS/apps/workshop-launch/demo.ts
// Shows the whole lifecycle in about 20 seconds: the real command, in throwaway worktrees, with a small
// stand-in for the Workshop server. Exits 0 only if every step ended as expected.
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createFixture, type Answer } from './fixture/repository.ts'
import { isFree, PORT_RANGE } from './ports.ts'

const fixture = createFixture()
const stranger = createServer()
let failed = false

async function step(title: string, expectedCode: number, ...answers: Promise<Answer>[]): Promise<void> {
  console.log(`\n## ${title}\n`)
  for (const { code, out, err } of await Promise.all(answers)) {
    console.log(`${(out + err).trim().replaceAll(fixture.folder, '<demo>')}\n(exit ${code})\n`)
    if (code !== expectedCode) failed = true
  }
}

try {
  const [a, b, broken] = [fixture.addWorktree(), fixture.addWorktree(), fixture.addWorktree('build-fails')]
  const run = (worktree: string, ...args: string[]) => fixture.begin(worktree, ...args).done

  let port: number = PORT_RANGE.first
  while (!await isFree(port)) port++
  stranger.listen(port, '127.0.0.1')
  await once(stranger, 'listening')
  console.log(`Another program holds port ${port}.`)

  await step('Ask for the port that is taken', 1, run(a, 'start', '--port', String(port)))
  await step('Start two worktrees at once', 0, run(a, 'start', '--owner', 'agent-a'), run(b, 'start', '--owner', 'agent-b'))
  await step('List them, with paths and owners hidden', 0, run(a, 'list', '--json', '--redact'))
  await step('Start a worktree whose build fails', 1, run(broken, 'start'))
  await step('Stop the first', 0, run(a, 'stop'))
  await step('The first is gone', 1, run(a, 'status'))
  await step('The second still answers', 0, run(b, 'status'))
} finally {
  stranger.close()
  await fixture.dispose()
}
console.log(failed ? 'Demo: FAIL' : 'Demo: pass')
process.exitCode = failed ? 1 : 0
