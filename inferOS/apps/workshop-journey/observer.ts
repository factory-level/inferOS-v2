import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { z } from 'zod'
import { FIXTURE } from './feature-map.ts'
import type { Manifest } from './manifest.ts'
import { Incomplete, Mismatch, parseJson } from './outcome.ts'

/** Reads stored state without the browser. Implementations must not write. */
export interface Observer {
  workspaceIds(): Promise<string[]>
  workspace(id: string): Promise<{ title: string; messages: { text: string; mine: boolean }[] }>
  fixture(): Promise<FixtureState>
}

/** What is stored for the fixture Gadget. The file's text is reduced to which pinned version it is. */
export interface FixtureState {
  chatId: number
  /** Whether a chat holds changes that nobody has accepted. */
  pending: boolean
  head: string
  /** Every commit reachable from the head, newest first. */
  revisions: { id: string; parents: string[] }[]
  value: 'before' | 'after' | 'other'
}

/** Runs one Workshop CLI command and returns what it printed on stdout. */
export type RunCli = (args: string[]) => Promise<string>

const REPO = join(import.meta.dirname, '../../..')
const CLI = join(REPO, 'packages/api-cli/src/bin.ts')

/** The password the CLI signs in with. The driver passes it on and never records it. */
export const PASSWORD_VARIABLE = 'CFOS_API_PASSWORD'

/** Runs this checkout's `cf-os api` as the manifest's owner, with only the variables it needs. */
export function workshopCli({ url, owner }: Pick<Manifest, 'url' | 'owner'>, password: string, entry = CLI): RunCli {
  const env = { PATH: process.env['PATH'], HOME: process.env['HOME'], [PASSWORD_VARIABLE]: password }
  return (args) => new Promise((resolve, reject) => {
    const signIn = args[0] === 'create-account' ? [] : ['--username', owner]
    let printed = ''
    let listed = false
    const child = execFile(process.execPath, [entry, 'api', '--url', url, ...signIn, ...args],
      { cwd: REPO, env, timeout: 60_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        // The CLI's own message may quote arguments or answers, so only the command is named.
        // 130 is how the CLI ends when it is interrupted, which happens here only after a complete list.
        if (error && !(listed && error.code === 130)) reject(new Incomplete(`the Workshop CLI could not finish: ${commandName(args)} (${cliFailure(error, stderr)})`))
        else resolve(stdout)
      })
    if (args[2] !== 'subscribe-to-workpieces') return
    child.stdout?.on('data', (chunk) => {
      printed += String(chunk)
      // `ready` follows an entry for every known Gadget. Waiting longer would only watch for later changes.
      if (listed || !/^\{"event":"ready".*\n/m.test(printed)) return
      listed = true
      child.kill('SIGINT')
    })
  })
}

/** Keep diagnostic categories, never the text of an error or the command arguments. */
export function cliFailure(error: { killed?: boolean; code?: string | number | null }, stderr: string) {
  if (error.killed) return 'process interrupted'
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'output limit'
  if (/timed out after [\d.]+s\./.test(stderr)) return 'deadline before subscription or reply'
  if (/\b(?:EMFILE|ENFILE|ENOMEM|EAGAIN|ENOSPC)\b/.test(stderr)) return 'host resources'
  return 'command failed'
}

/** The last command in the chain, without its arguments. */
const commandName = (args: string[]) => args.filter((arg) => /^[a-z]+(-[a-z]+)*$/.test(arg)).at(args[0] === 'open-workspace' ? 1 : 0) ?? 'command'

const commit = z.string().regex(/^[0-9a-f]{40}$/)
const chats = z.array(z.object({ id: z.number(), proposedChangeWorkpieces: z.array(z.number()).optional() }))
const commits = z.array(z.object({ oid: commit, parents: z.array(commit) }))
const event = z.object({ event: z.string(), args: z.unknown() })
const workpiece = z.object({
  summary: z.object({
    id: z.number(), type: z.string(), title: z.string(), chatId: z.number().optional(), commitId: commit.optional(),
  }),
})
const history = z.object({
  messages: z.array(z.object({
    type: z.string(), message: z.string().optional(), author: z.object({ type: z.string(), id: z.string() }),
  })),
})
const files = z.array(z.tuple([z.string(), z.object({ kind: z.string(), text: z.string().optional() })]))

export function readAnswer<T>(schema: z.ZodType<T>, text: string, what: string): T {
  const result = schema.safeParse(parseJson(text, what))
  if (!result.success) throw new Incomplete(`the Workshop CLI's answer has a new shape: ${what}`)
  return result.data
}

/** The permanent Gadgets in a workspace, from the CLI's event lines. */
export async function listGadgets(run: RunCli, workspace: string): Promise<{ id: number; title: string; head: string }[]> {
  // This limit starts before the CLI authenticates, including while multiple instances reload.
  // The read ends as soon as the CLI reports a complete list. Nothing here repeats a write or a model turn.
  const lines = (await run(['open-workspace', workspace, 'subscribe-to-workpieces', '--timeout', '8']))
    .split('\n').filter((line) => line !== '').map((line) => readAnswer(event, line, 'gadgets'))
  // Without `ready`, the list may be cut short and a count would prove nothing.
  if (!lines.some((line) => line.event === 'ready')) throw new Incomplete('the list of Gadgets did not finish')
  const latest = new Map<number, { id: number; title: string; head: string }>()
  for (const line of lines) {
    if (line.event !== 'entry') continue
    const entry = workpiece.safeParse(line.args)
    if (!entry.success) throw new Incomplete("the Workshop CLI's answer has a new shape: gadgets")
    const { id, type, title, chatId, commitId } = entry.data.summary
    if (type === 'gadget' && chatId === undefined && commitId !== undefined) latest.set(id, { id, title, head: commitId })
  }
  return [...latest.values()]
}

/** Observes through the Workshop CLI, in sessions of its own. */
export const cliObserver = ({ workspace }: Manifest, run: RunCli): Observer => ({
  workspaceIds: async () =>
    readAnswer(z.array(z.object({ id: z.string() })), await run(['list-workspaces']), 'workspaces').map(({ id }) => id),
  workspace: (id) => readConversation(run, id),
  fixture: () => readFixture(run, workspace),
})

async function readConversation(run: RunCli, id: string): ReturnType<Observer['workspace']> {
  const me = readAnswer(z.object({ id: z.string() }), await run(['whoami']), 'user')
  const { title } = readAnswer(z.object({ title: z.string() }), await run(['open-workspace', id, 'get-metadata']), 'workspace')
  const chat = onlyChat(await run(['open-workspace', id, 'list-chats']))
  const { messages } = readAnswer(history, await run(['open-workspace', id, 'get-chat-history', String(chat.id)]), 'chat history')
  return {
    title,
    messages: messages.filter(({ type }) => type === 'message').map(({ message = '', author }) => ({
      text: message, mine: author.type === 'user' && author.id === me.id,
    })),
  }
}

async function readFixture(run: RunCli, workspace: string): Promise<FixtureState> {
  const [gadget, ...more] = await listGadgets(run, workspace)
  if (gadget?.title !== FIXTURE.gadgetTitle || more.length > 0) {
    throw new Incomplete('the workspace does not hold exactly the seeded fixture')
  }
  const chat = onlyChat(await run(['open-workspace', workspace, 'list-chats']))
  const log = await run(['open-workspace', workspace, 'get-commit-log', gadget.head])
  const contents = await run(['open-workspace', workspace, 'read-files-at-commit', gadget.head, JSON.stringify([FIXTURE.file])])
  return {
    chatId: chat.id,
    pending: (chat.proposedChangeWorkpieces ?? []).length > 0,
    head: gadget.head,
    revisions: readAnswer(commits, log, 'revisions').map(({ oid, parents }) => ({ id: oid, parents })),
    value: whichValue(readAnswer(files, contents, 'files').find(([path]) => path === FIXTURE.file)?.[1].text),
  }
}

function onlyChat(answer: string): z.infer<typeof chats>[number] {
  const [chat, ...others] = readAnswer(chats, answer, 'chats')
  if (chat === undefined || others.length > 0) throw new Mismatch('the workspace does not hold exactly one chat')
  return chat
}

export function whichValue(stored: string | undefined): FixtureState['value'] {
  if (stored === FIXTURE.before.stored) return 'before'
  return stored === FIXTURE.after.stored ? 'after' : 'other'
}

/** How many revisions were added. A head that does not build on the old one is a rewrite, not a count. */
export function countWrites(before: FixtureState, after: FixtureState): number {
  const known = new Set(before.revisions.map(({ id }) => id))
  const kept = after.revisions.filter(({ id }) => known.has(id)).length
  if (kept !== known.size) throw new Mismatch('earlier revisions are missing from the Gadget')
  return after.revisions.length - kept
}

/** Throws unless the stored change is exactly the one save the map allows. */
export function checkOneSave(before: FixtureState, after: FixtureState): void {
  const writes = countWrites(before, after)
  if (writes !== FIXTURE.expectedWrites) throw new Mismatch(`expected ${FIXTURE.expectedWrites} new revision, found ${writes}`)
  const parents = after.revisions.find(({ id }) => id === after.head)?.parents ?? []
  if (parents.length !== 1 || parents[0] !== before.head) throw new Mismatch('the new revision does not follow the old head')
  if (after.value !== 'after') throw new Mismatch('the stored file is not the expected text')
  if (after.pending) throw new Mismatch('changes are still pending after the save')
}
