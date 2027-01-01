/** Synthetic parts shared by the demos and the tests. Nothing here names a real person, place or account. */
import { createIds } from '../../libs/replay/index.ts'
import { createAccess } from './access.ts'
import { createHostBridge, type HostBridge, type Peer, type Problem, type Schedule } from './bridge.ts'
import type { Binding, ToolDefinition, ToolResult } from './protocol.ts'
import { createScriptedClient, type ScriptedClientOptions } from './scripted-client.ts'
import { createWorkshopRun, type ProductTools, type WorkshopRun } from './workshop-run.ts'

export const binding: Binding = {
  origin: 'http://localhost:3000', owner: 'fake-ada', workspace: 'workspace-1', worktreeId: 'worktree-1',
  runId: 'run-1', sessionRef: null, provider: 'codex', model: 'scripted-model', effort: 'low',
}
export const peer: Peer = { origin: binding.origin, owner: binding.owner }

/** What crossed between the two processes, as text. `lost` messages were sent but never arrived. */
export interface WireRecord {
  from: 'workshop' | 'host'
  text: string
  lost: boolean
}

/** Joins both ends in memory, in place of a transport. Messages in flight when it is cut are lost. */
function joinLocally(bridge: HostBridge, as: Peer, run: WorkshopRun, wire: WireRecord[]) {
  let open = true
  const deliver = (from: WireRecord['from'], text: string, receive: (text: string) => void) => {
    const record = { from, text, lost: true }
    wire.push(record)
    queueMicrotask(() => {
      if (!open) return
      record.lost = false
      receive(text)
    })
  }
  const host = bridge.connect(as, (text) => deliver('host', text, run.receive))
  run.connected((text) => deliver('workshop', text, host.receive))
  return {
    cut() {
      open = false
      host.close()
      run.disconnected()
    },
  }
}

/** Timers that fire only when told to. */
function createManualSchedule() {
  const waiting = new Set<() => void>()
  const schedule: Schedule = (_, work) => {
    waiting.add(work)
    return () => void waiting.delete(work)
  }
  return {
    schedule,
    waiting: () => waiting.size,
    elapse() {
      const due = [...waiting]
      waiting.clear()
      for (const work of due) work()
    },
  }
}

const definition = (name: string, description: string): ToolDefinition =>
  ({ name, description, inputSchema: { type: 'object', properties: { text: { type: 'string' } } } })

/**
 * Stands in for the Workshop's scoped tools and its Gatekeeper. `notes.append` is permitted, `notes.delete`
 * is refused, and `notes.publish` is queued for a person to decide, like `ApprovalQueue.submitAction()`.
 */
export function createFakeTools() {
  const effects: string[] = []
  const queued: string[] = []
  let permitted = true
  const decide = (name: string, input: unknown): ToolResult => {
    if (!permitted) return { status: 'revoked' }
    const text = JSON.stringify(input)
    if (name === 'notes.append') {
      effects.push(text)
      return { status: 'completed', output: { notes: effects.length } }
    }
    if (name === 'notes.publish') return { status: 'awaiting_decision', actionId: queued.push(text) }
    return { status: 'refused', reason: 'The synthetic Gatekeeper does not allow this action.' }
  }
  const tools: ProductTools = {
    definitions: [
      definition('notes.append', 'Append a note'), definition('notes.delete', 'Delete every note'),
      definition('notes.publish', 'Publish a note once a person approves'),
    ],
    call: async ({ name, input }) => decide(name, input),
  }
  return {
    tools, effects,
    withdraw() {
      permitted = false
    },
    /** The person decides in the Workshop. Nothing about it crosses the bridge. */
    approve() {
      effects.push(...queued.splice(0))
    },
  }
}

export interface SetupOptions extends Partial<ScriptedClientOptions> {
  tools?: ProductTools
  installed?: boolean
}

/** One approved run with both ends, not yet joined. */
export function setUp({ tools, installed = true, ...script }: SetupOptions = {}) {
  const fake = createFakeTools()
  const offered = tools ?? fake.tools
  const access = createAccess()
  const client = createScriptedClient({ provider: binding.provider, scripts: [[{ say: 'Hello' }]], ...script })
  const hostTimers = createManualSchedule()
  const workshopTimers = createManualSchedule()
  const problems: Problem[] = []
  const bridge = createHostBridge({
    environment: 'test', adapters: installed ? [client.adapter] : [], access, schedule: hostTimers.schedule,
    onProblem: (problem) => problems.push(problem),
  })
  const toolNames = offered.definitions.map(({ name }) => name)
  const revoke = access.approve({ binding, tools: toolNames })
  const newId = createIds()
  const events: string[] = []
  const wire: WireRecord[] = []
  const openRun = (as: Binding) => createWorkshopRun({
    binding: as, prompt: 'A synthetic request', tools: offered, newId, schedule: workshopTimers.schedule,
    onEvent: (event) => events.push(event.type === 'text' ? event.text : event.type),
  })
  const run = openRun(binding)
  return {
    access, bridge, client, effects: fake.effects, events, fake, hostTimers, openRun, problems, revoke, run, toolNames, wire, workshopTimers,
    join: (other: WorkshopRun = run) => joinLocally(bridge, peer, other, wire),
  }
}
