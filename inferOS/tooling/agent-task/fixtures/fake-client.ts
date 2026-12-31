// Stands in for both clients without calling a model. FAKE_LOG gets one line per launch.
// FAKE_CLIENT chooses what it does and FAKE_USAGE=none leaves out the usage report.

import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

const [client, ...args] = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('fake 1.0.0')
  process.exit(0)
}

const log = process.env['FAKE_LOG']
if (log === undefined) throw new Error('FAKE_LOG is not set')
appendFileSync(log, `${JSON.stringify({ client, args, prompt: readFileSync(0, 'utf8') })}\n`)
const launch = readFileSync(log, 'utf8').trimEnd().split('\n').length

switch (process.env['FAKE_CLIENT']) {
  case 'wrong':
    // A different wrong answer each time, so only the attempt limit can stop it.
    writeFileSync('answer.txt', `wrong ${launch}\n`)
    writeFileSync(`note-${launch}.txt`, 'a new file\n')
    break
  case 'same':
    break
  case 'fix':
    writeFileSync('answer.txt', 'right\n')
    break
  case 'crash-once':
    if (launch === 1) {
      console.error('network error')
      process.exit(1)
    }
    writeFileSync('answer.txt', 'right\n')
    break
  case 'hang':
    // Hard to stop: it ignores polite signals and has a child that does too.
    writeFileSync('answer.txt', 'half done\n')
    process.on('SIGTERM', () => {})
    spawn('sh', ['-c', 'trap "" TERM; while :; do sleep 0.1; done'], { stdio: 'ignore' })
    appendFileSync(`${log}.pid`, `${process.pid}\n`)
    setInterval(() => {}, 1_000)
    await new Promise(() => {})
}

const report = process.env['FAKE_USAGE'] !== 'none'
if (client === 'claude') {
  console.log(JSON.stringify({
    type: 'result', is_error: false, result: 'I tried.',
    ...(report ? { total_cost_usd: 0.25, usage: { input_tokens: 900, output_tokens: 100 } } : {}),
  }))
} else {
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'I tried.' } }))
  console.log(JSON.stringify({ type: 'turn.completed', ...(report ? { usage: { input_tokens: 900, output_tokens: 100 } } : {}) }))
}
