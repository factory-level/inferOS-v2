/** Runnable examples with a scripted client. Each prints what crossed between the processes, without contents. */
import { setImmediate } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { createHostBridge } from './bridge.ts'
import { binding, setUp, type WireRecord } from './fixture.ts'
import { type Command, decodeCommand, decodeReply, OUTCOMES, REFUSALS, type Reply, type RunEvent } from './protocol.ts'
import type { RunResult } from './workshop-run.ts'

const append = (callId: string) => ({ call: { callId, name: 'notes.append', input: { text: 'synthetic' } } })

function describeEvent(event: RunEvent): string {
  switch (event.type) {
    case 'tool.call':
    case 'tool.refused': return `${event.type} ${event.callId} ${event.name}`
    case 'tool.settled': return `${event.type} ${event.callId} ${event.status}`
    case 'finished': return `${event.type} ${event.outcome}`
    default: return event.type
  }
}

function describeMessage(message: Command | Reply): string {
  switch (message.type) {
    case 'run.start': return `run.start ${message.binding.runId}, ${message.tools.length} tools`
    case 'run.attach': return `run.attach after #${message.afterSequence}`
    case 'tool.result': return `tool.result ${message.callId} ${message.result.status}`
    case 'request.refused': return `request.refused ${message.code}`
    case 'run.event': return `#${message.sequence} ${describeEvent(message.event)}`
    default: return message.type
  }
}

/** Names the kind of each message. Prompts, texts, inputs and outputs are left out. */
function transcript(wire: readonly WireRecord[]): string[] {
  return wire.map(({ from, text, lost }) => {
    const decoded = from === 'host' ? decodeReply(text) : decodeCommand(text)
    const arrow = from === 'host' ? 'host     -> workshop' : 'workshop -> host    '
    return `${arrow}  ${decoded.ok ? describeMessage(decoded.message) : decoded.code}${lost ? '  (lost)' : ''}`
  })
}

function explain(result: RunResult): string {
  return result.status === 'finished'
    ? `result: ${result.outcome}. ${OUTCOMES[result.outcome]}`
    : `result: refused, ${result.code}. ${REFUSALS[result.code]}`
}

interface Expected {
  ending: string
  effects: number
}

/** Waits for the run, then compares how it ended and how many actions took effect. */
async function conclude(s: ReturnType<typeof setUp>, expected: Expected, run = s.run) {
  const result = await run.result
  await setImmediate()
  const found: Expected = { ending: result.status === 'finished' ? result.outcome : result.code, effects: s.effects.length }
  const problems = isDeepStrictEqual(found, expected) ? [] : [`expected ${JSON.stringify(expected)}, got ${JSON.stringify(found)}`]
  return { lines: [...transcript(s.wire), `actions that took effect: ${found.effects}`, explain(result)], problems }
}

const DEMOS = {
  async 'success'() {
    const s = setUp({ scripts: [[{ say: 'Adding a note' }, append('call-1'), { say: 'Done' }]] })
    s.join()
    return conclude(s, { ending: 'completed', effects: 1 })
  },
  async 'refusal'() {
    const s = setUp({ scripts: [[
      { call: { callId: 'call-1', name: 'notes.delete', input: {} } },
      { call: { callId: 'call-2', name: 'shell', input: { command: 'synthetic' } } }, { say: 'Neither was allowed' },
    ]] })
    s.join()
    return conclude(s, { ending: 'completed', effects: 0 })
  },
  async 'decision'() {
    const s = setUp({ scripts: [[{ call: { callId: 'call-1', name: 'notes.publish', input: {} } }], [{ say: 'Published' }]] })
    s.join()
    const first = await conclude(s, { ending: 'awaiting_decision', effects: 0 })
    s.wire.length = 0
    s.fake.approve()
    const next = { ...binding, runId: 'run-2', sessionRef: 'session-1' }
    s.access.approve({ binding: next, tools: s.toolNames })
    const run = s.openRun(next)
    s.join(run)
    const second = await conclude(s, { ending: 'completed', effects: 1 }, run)
    return {
      lines: [...first.lines, '-- a person approves the action in the Workshop, and a new run on the host --', ...second.lines],
      problems: [...first.problems, ...second.problems],
    }
  },
  async 'revoked'() {
    const s = setUp({ ignoresInterrupt: true, scripts: [[append('call-1'), { wait: 'revoked' }, { say: 'Late' }, append('call-2')]] })
    s.join()
    await s.client.reached('revoked')
    s.revoke()
    s.client.release('revoked')
    return conclude(s, { ending: 'permission_revoked', effects: 1 })
  },
  async 'stale'() {
    const s = setUp({ scripts: [[append('call-1')]] })
    s.access.approve({ binding: { ...binding, runId: 'run-2' }, tools: s.toolNames })
    s.join()
    return conclude(s, { ending: 'stale_binding', effects: 0 })
  },
  async 'cancelled'() {
    const s = setUp({ scripts: [[{ say: 'Working' }, { wait: 'cancelled' }, append('call-1')]] })
    s.join()
    await s.client.reached('cancelled')
    s.run.cancel()
    return conclude(s, { ending: 'cancelled', effects: 0 })
  },
  async 'missing-provider'() {
    // Claude is installed and ready, but the run was approved for Codex.
    const s = setUp({ provider: 'claude' })
    s.join()
    const { lines, problems } = await conclude(s, { ending: 'provider_missing', effects: 0 })
    return { lines: [...lines, `runs given to the other provider: ${s.client.log.runs.length}`], problems }
  },
  async 'reconnect'() {
    const s = setUp({ scripts: [[append('call-1'), { say: 'Done' }]] })
    const link = s.join()
    // The note is added and the answer is sent, but it never reaches the host.
    while (s.effects.length === 0 || s.wire.at(-1)?.from === 'host') await Promise.resolve()
    link.cut()
    await setImmediate()
    s.join()
    return conclude(s, { ending: 'completed', effects: 1 })
  },
  async 'disabled'() {
    const lines: string[] = []
    const problems: string[] = []
    for (const environment of [undefined, 'production', 'staging']) {
      try {
        createHostBridge({ environment, adapters: [], access: setUp().access })
        problems.push(`a bridge was made for ${environment}`)
      } catch (error) {
        lines.push(`${environment ?? 'no environment'}: ${error instanceof Error ? error.message : 'refused'}`)
      }
    }
    return { lines, problems }
  },
} satisfies Record<string, () => Promise<{ lines: string[]; problems: string[] }>>

export type Scenario = keyof typeof DEMOS
export const SCENARIOS = [
  'success', 'refusal', 'decision', 'revoked', 'stale', 'cancelled', 'missing-provider', 'reconnect', 'disabled',
] as const satisfies readonly Scenario[]

export const runScenario = (name: Scenario) => DEMOS[name]()
