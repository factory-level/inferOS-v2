/** A client that follows a script, so tests, CI and demos need no subscription and no installed client. */
import type { ClientEvent, ClientRequest, ClientRun, HostClientAdapter } from './adapter.ts'
import type { ClientStatus, Provider, ToolCall, ToolResult } from './protocol.ts'

export type ScriptStep =
  | { say: string }
  | { call: ToolCall }
  /** Holds until `release` is called with the same name, or the run is interrupted. */
  | { wait: string }
  | { raw: ClientEvent }
  | { fail: true }
  | { end: true }
  | { crash: string }

export interface ScriptedClientOptions {
  provider: Provider
  /** One script for each start or resume, in order. A script that runs out completes. */
  scripts: readonly (readonly ScriptStep[])[]
  status?: ClientStatus
  /** Broken on purpose: it carries on, and the interrupt never settles. */
  ignoresInterrupt?: boolean
  /** Broken on purpose: the interrupt is rejected. */
  interruptFails?: boolean
}

/** What the client was asked to do, and what it was told. */
export interface ScriptedLog {
  runs: { sessionRef: string | null; prompt: string }[]
  results: ToolResult[]
  interrupts: number
}

export const READY = {
  availability: 'available', authentication: 'scripted', hostToolsDisabled: true, models: [{ id: 'scripted-model', efforts: ['low', 'high'] }],
} as const satisfies ClientStatus

export function createScriptedClient({
  provider, scripts, status = READY, ignoresInterrupt = false, interruptFails = false,
}: ScriptedClientOptions) {
  const log: ScriptedLog = { runs: [], results: [], interrupts: 0 }
  const gates = new Map<string, { reached: PromiseWithResolvers<void>; released: PromiseWithResolvers<void> }>()
  const gate = (name: string) => {
    const found = gates.get(name) ?? { reached: Promise.withResolvers<void>(), released: Promise.withResolvers<void>() }
    gates.set(name, found)
    return found
  }

  const run = (resumed: string | null, { prompt, callTool }: ClientRequest): ClientRun => {
    const script = scripts[log.runs.length] ?? []
    log.runs.push({ sessionRef: resumed, prompt })
    const sessionRef = resumed ?? `session-${log.runs.length}`
    const stopped = Promise.withResolvers<void>()
    let interrupted = false

    async function* play(): AsyncGenerator<ClientEvent> {
      yield { type: 'session', sessionRef }
      for (const step of script) {
        if (interrupted) return
        if ('say' in step) yield { type: 'text', text: step.say }
        else if ('call' in step) log.results.push(await callTool(step.call))
        else if ('wait' in step) {
          gate(step.wait).reached.resolve()
          await Promise.race([gate(step.wait).released.promise, stopped.promise])
        } else if ('raw' in step) yield step.raw
        else if ('fail' in step) yield { type: 'failed' }
        else if ('end' in step) return
        else throw new Error(step.crash)
      }
      if (!interrupted) yield { type: 'completed' }
    }

    return {
      events: play(),
      async interrupt() {
        log.interrupts += 1
        if (interruptFails) throw new Error('the scripted client would not stop')
        if (ignoresInterrupt) return new Promise(() => {})
        interrupted = true
        stopped.resolve()
      },
    }
  }

  const adapter: HostClientAdapter = {
    provider,
    describe: async () => status,
    start: (request) => run(null, request),
    resume: (sessionRef, request) => run(sessionRef, request),
  }
  return {
    adapter, log,
    reached: (name: string) => gate(name).reached.promise,
    release: (name: string) => gate(name).released.resolve(),
  }
}
