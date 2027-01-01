import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { Counter } from '../../infra/host-clients/counter.ts'
import type { RunCli } from '../workshop-journey/observer.ts'
import { Incomplete, Mismatch } from '../workshop-journey/outcome.ts'
import { clientSource, readDesign } from './gadget.ts'
import { openCounter, Refused } from './index.ts'

const WORKSPACE = 'a'.repeat(64)
const CHAT = 7
const FIRST: Counter = { title: 'Visit counter', label: 'Add 1', increment: 1, color: 'blue' }
const SECOND: Counter = { title: 'Visit counter', label: 'Add 2', increment: 2, color: 'green' }
const WRITES = ['create-gadget', 'submit-code-change', 'merge-changes']

const submission = z.object({
  generation: z.number(), revision: z.number(), clientId: z.string(), seq: z.literal(1),
  pins: z.array(z.object({ gadgetId: z.number(), baseCommit: z.string() })),
  change: z.record(z.string(), z.array(z.tuple([z.string(), z.object({ set: z.string() })]))),
})
type Commit = { oid: string; parents: string[]; files: Map<string, string> }
type Pending = { pending: z.infer<typeof submission> | undefined; calls: string[][] }

/** A scripted Workshop CLI: one workspace with one chat, answering in the real CLI's shapes. */
function scriptedCli() {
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
    expect([open, workspace]).toEqual(['open-workspace', WORKSPACE])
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

describe('one create, then one edit', () => {
  it('stores each as one revision on the pinned head and reads it back', async () => {
    const { state, open } = scriptedCli()
    const counter = open()
    const created = await counter.apply('create', FIRST)
    expect(created).toEqual({ gadgetId: 3, head: state.gadgets[0]?.commitId, revisions: 2, design: FIRST })
    const edited = await counter.apply('edit', SECOND)
    expect(edited).toEqual({ gadgetId: 3, head: state.gadgets[0]?.commitId, revisions: 3, design: SECOND })
    expect(state.commits[0]?.parents).toEqual([created.head])
    expect(await open().observe()).toEqual(edited)
    expect(state.writes()).toEqual(['create-gadget', 'submit-code-change', 'merge-changes', 'submit-code-change', 'merge-changes'])
  })

  it('names the Gadget itself, so that no model is asked to', async () => {
    const { state, open } = scriptedCli()
    await open().apply('create', FIRST)
    expect(state.calls.find((args) => args[2] === 'create-gadget')?.slice(2))
      .toEqual(['create-gadget', 'Synthetic counter', '--binding-name', 'COUNTER', 'list-bindings'])
  })

  it('lets a new adapter make the edit, and never a second one', async () => {
    const { state, open } = scriptedCli()
    await open().apply('create', FIRST)
    await open().apply('edit', SECOND)
    const writes = state.writes().length
    await expect(open().apply('edit', SECOND)).rejects.toThrow(new Refused('the counter was already edited'))
    await expect(open().apply('create', FIRST)).rejects.toThrow(new Refused('the workspace already has a Gadget'))
    expect(state.writes()).toHaveLength(writes)
  })
})

describe('requests that must not write', () => {
  it('refuses a duplicate without touching the record', async () => {
    const { state, open } = scriptedCli()
    const counter = open()
    const created = await counter.apply('create', FIRST)
    const calls = state.calls.length
    await expect(counter.apply('create', FIRST)).rejects.toThrow(new Refused('the create was already sent'))
    expect(state.calls).toHaveLength(calls)
    expect(await counter.observe()).toEqual(created)
  })

  it('refuses a second request while one is running', async () => {
    const { state, open } = scriptedCli()
    const counter = open()
    const first = counter.apply('create', FIRST)
    await expect(counter.apply('create', FIRST)).rejects.toThrow('still running')
    await first
    expect(state.writes()).toHaveLength(3)
  })

  it('refuses an edit before there is a counter, and can still create one', async () => {
    const { state, open } = scriptedCli()
    const counter = open()
    await expect(counter.apply('edit', SECOND)).rejects.toThrow(Incomplete)
    expect(state.writes()).toEqual([])
    await expect(counter.apply('create', FIRST)).resolves.toMatchObject({ revisions: 2 })
  })

  it.each([
    ['code in the title', { ...FIRST, title: '</script><script>' }],
    ['a quote in the label', { ...FIRST, label: 'Add `${x}`' }],
    ['an edit sent as a create', SECOND],
    ['an extra field', { ...FIRST, script: 'alert(1)' }],
  ])('refuses %s', async (_, design) => {
    const { state, open } = scriptedCli()
    await expect(open().apply('create', design)).rejects.toThrow('unexpected reply')
    expect(state.calls).toEqual([])
  })

  it.each([
    ['another chat', { chats: [{ id: CHAT }, { id: 8 }] }],
    ['a different chat', { chats: [{ id: 8 }] }],
    ['an agent at work', { chatExtra: { activeAgent: { type: 'agent' } } }],
    ['a pending action', { chatExtra: { pendingActions: 1 } }],
    ['a pending change', { chatExtra: { proposedChangeWorkpieces: [9] } }],
  ])('refuses a workspace with %s', async (_, change) => {
    const { state, open } = scriptedCli()
    Object.assign(state, change)
    await expect(open().apply('create', FIRST)).rejects.toThrow(Mismatch)
    expect(state.writes()).toEqual([])
  })

  it.each([['--url=x', CHAT], ['short', CHAT], [WORKSPACE, -1], [WORKSPACE, 1.5]])('refuses the ids %s and %s', (workspace, chat) => {
    expect(() => openCounter(scriptedCli().run, workspace, chat)).toThrow(Refused)
  })
})

describe('revoke', () => {
  it('leaves the record intact and readable', async () => {
    const { state, open } = scriptedCli()
    const counter = open()
    const created = await counter.apply('create', FIRST)
    counter.revoke()
    const writes = state.writes().length
    await expect(counter.apply('edit', SECOND)).rejects.toThrow(new Refused('access was revoked'))
    expect(state.writes()).toHaveLength(writes)
    expect(await counter.observe()).toEqual(created)
  })

  it('stops an edit that was submitted but not accepted', async () => {
    const { state, open } = scriptedCli()
    const counter = open()
    const created = await counter.apply('create', FIRST)
    state.after = (command) => { if (command === 'submit-code-change') counter.revoke() }
    await expect(counter.apply('edit', SECOND)).rejects.toThrow('access was revoked')
    expect(await counter.observe()).toEqual(created)
    await expect(open().apply('edit', SECOND)).rejects.toThrow('already has pending changes')
  })
})

describe('an interrupted or contested write', () => {
  it('never resends an edit whose answer was lost, and finds it stored', async () => {
    const { state, open } = scriptedCli()
    const counter = open()
    await counter.apply('create', FIRST)
    state.after = (command) => { if (command === 'merge-changes') throw new Incomplete('the Workshop CLI could not finish') }
    await expect(counter.apply('edit', SECOND)).rejects.toThrow(Incomplete)
    const writes = state.writes().length
    await expect(counter.apply('edit', SECOND)).rejects.toThrow('already sent')
    await expect(open().apply('edit', SECOND)).rejects.toThrow('already edited')
    expect(state.writes()).toHaveLength(writes)
    expect(await counter.observe()).toMatchObject({ revisions: 3, design: SECOND })
  })

  it('does not accept a change that landed on top of another', async () => {
    const { state, open } = scriptedCli()
    state.before = (command) => {
      if (command === 'submit-code-change') state.revision += 1
      return undefined
    }
    await expect(open().apply('create', FIRST)).rejects.toThrow('more than this change')
    expect(state.writes()).not.toContain('merge-changes')
  })

  it('does not edit a counter that moved since it was created', async () => {
    const { state, open } = scriptedCli()
    const counter = open()
    await counter.apply('create', FIRST)
    const [gadget] = state.gadgets
    if (gadget) gadget.commitId = state.commit(new Map(state.commits[0]?.files), [gadget.commitId])
    const writes = state.writes().length
    await expect(counter.apply('edit', SECOND)).rejects.toThrow('changed since')
    expect(state.writes()).toHaveLength(writes)
  })

  it.each(['stale', 'failed'])('reports an accept that is %s', async (outcome) => {
    const { state, open } = scriptedCli()
    state.before = (command) => command === 'merge-changes' ? JSON.stringify({ outcome }) : undefined
    await expect(open().apply('create', FIRST)).rejects.toThrow('not accepted')
  })

  it('does not believe an accept that stored nothing', async () => {
    const { state, open } = scriptedCli()
    const counter = open()
    await counter.apply('create', FIRST)
    state.before = (command) => command === 'merge-changes' ? '{"outcome":"merged"}' : undefined
    await expect(counter.apply('edit', SECOND)).rejects.toThrow('not the requested one')
  })
})

describe('observe', () => {
  it('reads the committed files each time and refuses any other code', async () => {
    const { state, open } = scriptedCli()
    const counter = open()
    await counter.apply('create', FIRST)
    state.commits[0]?.files.set('client.js', `${clientSource(FIRST)}fetch("/")\n`)
    await expect(counter.observe()).rejects.toThrow('not one this adapter wrote')
    state.commits[0]?.files.set('client.js', clientSource(FIRST)).set('server.js', 'export {}')
    await expect(counter.observe()).rejects.toThrow('not one this adapter wrote')
  })

  it('has no receipt for an empty workspace', async () => {
    await expect(scriptedCli().open().observe()).rejects.toThrow(Incomplete)
  })
})

describe('the Gadget', () => {
  /** Just enough of the page for `main()`. */
  class FakeElement {
    textContent = ''
    type = ''
    children: FakeElement[] = []
    clicks: (() => void)[] = []
    readonly tag: string
    constructor(tag: string) { this.tag = tag }
    append(...children: FakeElement[]) { this.children.push(...children) }
    replaceChildren(...children: FakeElement[]) { this.children = children }
    addEventListener(_: string, listener: () => void) { this.clicks.push(listener) }
  }

  it.each([FIRST, SECOND])('counts from 0 by $increment', (design) => {
    const body = new FakeElement('body')
    const document = { body, head: new FakeElement('head'), createElement: (tag: string) => new FakeElement(tag) }
    // A script has no exports, so the default export becomes a variable that the last line starts.
    const script = clientSource(design).replace('export default', 'const entry =')
    runInNewContext(`${script}\nentry.main()`, { document })

    const [heading, output, button] = body.children[0]?.children ?? []
    expect([heading?.tag, heading?.textContent]).toEqual(['h1', design.title])
    expect([button?.tag, button?.type, button?.textContent]).toEqual(['button', 'button', design.label])
    expect([output?.tag, output?.textContent]).toEqual(['output', '0'])
    for (const click of [1, 2, 3]) {
      button?.clicks.forEach((listener) => listener())
      expect(output?.textContent).toBe(String(click * design.increment))
    }
  })

  it.each([FIRST, SECOND])('gives back the design it was written from', (design) => {
    expect(readDesign(clientSource(design))).toEqual(design)
  })
})
