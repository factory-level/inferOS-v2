import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { RunCli } from '../workshop-journey/observer.ts'
import { openCounter } from './index.ts'

export const WORKSPACE = 'a'.repeat(64)
export const CHAT = 7
const WRITES = ['create-gadget', 'submit-code-change', 'merge-changes']

const submission = z.object({
  generation: z.number(), revision: z.number(), clientId: z.string(), seq: z.literal(1),
  pins: z.array(z.object({ gadgetId: z.number(), baseCommit: z.string() })),
  change: z.record(z.string(), z.array(z.tuple([z.string(), z.object({ set: z.string() })]))),
})
type Commit = { oid: string; parents: string[]; files: Map<string, string> }
type Pending = { pending: z.infer<typeof submission> | undefined; calls: string[][] }

/** A scripted Workshop CLI: one workspace with one chat, answering in the real CLI's shapes. */
export function scriptedCli() {
  const commits: Commit[] = []
  const gadgets: { id: number; title: string; commitId: string }[] = []
  const held: Pending = { pending: undefined, calls: [] }
  const state = {
    ...held, commits, gadgets, generation: 0, revision: 0,
    chats: [{ id: CHAT }], chatExtra: {},
    /** Replaces or follows an answer. Return undefined to leave it alone. */
    before: (_command: string): string | undefined => undefined,
    after: (_command: string): void => undefined,
    commit(files: Map<string, string>, parents: string[]) {
      const oid = createHash('sha1').update(`${commits.length}`).digest('hex')
      commits.unshift({ oid, parents, files })
      return oid
    },
    writes: () => state.calls.map((args) => args[2] ?? '').filter((name) => WRITES.includes(name)),
  }

  function answer(command: string, args: string[]): unknown {
    const [gadget] = gadgets
    switch (command) {
      case 'list-chats': return state.chats
      case 'create-gadget':
        gadgets.push({ id: gadgets.length + 3, title: args[0] ?? '', commitId: state.commit(new Map(), []) })
        return []
      case 'get-chat-metadata': return {
        id: CHAT, title: 'Chat', mode: 'review',
        ...(state.pending && { proposedChangeWorkpieces: [gadget?.id] }),
        ...((state.generation > 0 || state.pending) && { codeBase: {
          generation: state.generation, revision: state.revision,
          pins: state.pending?.pins.map((pin) => ({ ...pin, mergedCommit: pin.baseCommit })) ?? [],
        } }),
        ...state.chatExtra,
      }
      case 'submit-code-change':
        state.pending = submission.parse(JSON.parse(args[1] ?? ''))
        state.revision += 1
        return { generation: state.generation, revision: state.revision }
      case 'merge-changes': {
        if (!gadget || !state.pending) return { outcome: 'merged' }
        if (state.pending.pins[0]?.baseCommit !== gadget.commitId) return { outcome: 'stale' }
        const files = new Map([...commits[0]?.files ?? [], ...(state.pending.change[gadget.id] ?? []).map(([path, { set }]) => [path, set] as const)])
        gadget.commitId = state.commit(files, [gadget.commitId])
        Object.assign(state, { pending: undefined, generation: state.generation + 1, revision: 0 })
        return { outcome: 'merged' }
      }
      case 'get-commit-log': return commits.map(({ oid, parents }) => ({ oid, parents, message: 'm\n' }))
      case 'read-files-at-commit': {
        const files = commits.find(({ oid }) => oid === args[0])?.files
        return z.array(z.string()).parse(JSON.parse(args[1] ?? '')).map((path) => {
          const text = files?.get(path)
          return [path, text === undefined ? { kind: 'absent' } : { kind: 'text', text }]
        })
      }
      default: throw new Error(`not scripted: ${command}`)
    }
  }

  const run: RunCli = async (args) => {
    state.calls.push(args)
    const [open, workspace, command = '', ...rest] = args
    if (open !== 'open-workspace' || workspace !== WORKSPACE) throw new Error('not the scripted workspace')
    const replaced = state.before(command)
    if (replaced !== undefined) return replaced
    const text = command === 'subscribe-to-workpieces'
      ? [...gadgets.map((summary) => ({ event: 'entry', args: { summary: { type: 'gadget', ...summary } } })), { event: 'ready', args: {} }]
        .map((line) => JSON.stringify(line)).join('\n')
      : JSON.stringify(answer(command, rest))
    state.after(command)
    return text
  }
  return { state, run, open: () => openCounter(run, WORKSPACE, CHAT) }
}
