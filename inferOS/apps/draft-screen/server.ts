import type { DatabaseSync } from 'node:sqlite'
import { readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { z } from 'zod'
import type { Drafts, DraftsOptions, SaveDraftInput, SaveDraftResult } from '../../domains/drafts/index.ts'
import { createExportSink, systemSources } from '../../infra/decision-trace/sinks.ts'
import { createSqliteDrafts, openDraftDatabase } from '../../infra/drafts/sqlite.ts'
import { createTracer, type OperationTrace } from '../../libs/decision-trace/index.ts'
import { draftFormFields } from '../draft-form/generated/form-fields.ts'

/** Both can load a draft. Only `ada` initially has permission to save. */
export const ACCOUNTS = ['ada', 'ben'] as const
export type Account = (typeof ACCOUNTS)[number]
const draftIds = z.enum(['D-17', 'D-18'])
export type DraftId = z.infer<typeof draftIds>

/** An optimized copy of the page, for measuring. `index.html` still has the `fields` comment. */
export interface BuiltScreen {
  html: string
  /** Scripts and styles by their path from the root of the site, such as `assets/index.js`. */
  files: ReadonlyMap<string, string>
}

export interface DraftScreenOptions {
  /** The SQLite file. Another connection may read it to check what was stored. */
  database: string
  /** Where decision traces go, one JSON line per event. */
  trace: string
  /** The local browser driver supplies its TypeScript transform for the two source modules. */
  toJavaScript: (path: string, source: string) => string
  /** Serves this copy instead of the source files. */
  built?: BuiltScreen
  /** For tests of the tests: a store that misbehaves. */
  openDrafts?: (db: DatabaseSync, options: DraftsOptions) => Drafts
}

export interface DraftScreen {
  url: string
  /** Save requests that arrived over HTTP, answered or not. */
  saveRequests(): number
  allow(account: Account, draftId: DraftId, allowed: boolean): void
  /** The next save is carried out, but its answer never arrives. */
  loseNextAnswer(): void
  /** Signal when the next load is ready. Keep its answer until the returned function is called. */
  holdNextLoad(draftId: DraftId, onHeld?: () => void): () => void
  /** Saves as `ada` from somewhere else. */
  saveElsewhere(input: SaveDraftInput): Promise<SaveDraftResult>
  close(): Promise<void>
}

/** Only the shape. The drafts domain checks the limits and answers for them. */
const saveRequest = z.strictObject({
  draftId: draftIds, expectedRevision: z.number(), operationKey: z.string(), title: z.string(), body: z.string(),
})

const APPS = join(import.meta.dirname, '..')
/** Every file the browser may load. */
const MODULES = ['draft-screen/client.ts', 'draft-fixture/editor.ts']

/** Serves the screen on this machine only, with a local database and no outside service. */
export async function startDraftScreen(options: DraftScreenOptions): Promise<DraftScreen> {
  const { database, trace, toJavaScript, built, openDrafts = createSqliteDrafts } = options
  const host = '127.0.0.1'
  // Reserve the walkthrough ID for a single page in a fresh fixture. A reload, another tab
  // or a server reopened on the same database must allocate its own IDs.
  let firstPage = database === ':memory:' || !statSync(database, { throwIfNoEntry: false })?.size
  const db = openDraftDatabase(database)
  const tracer = createTracer(systemSources(createExportSink(trace)))
  const grants = new Set(['ada/D-17', 'ada/D-18'])
  const services = new Map(ACCOUNTS.map((account) =>
    [account, openDrafts(db, { maySave: (draftId) => grants.has(`${account}/${draftId}`) })]))
  const attempts = new Map<string, OperationTrace>()
  const held = new Map<string, { released: Promise<void>, onHeld?: () => void }>()
  let saveRequests = 0
  let loseAnswer = false

  const save = (account: Account, drafts: Drafts, input: SaveDraftInput) => {
    const key = `${account}/${input.operationKey}`
    const attempt = tracer.begin('draft.save', attempts.get(key))
    attempts.set(key, attempt)
    return drafts.saveDraft(input, attempt)
  }

  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    // On a connection it has used before, Chromium repeats a POST that got no answer by itself. The
    // person would then never see that the answer was lost.
    response.setHeader('connection', 'close')
    response.setHeader('cache-control', 'no-store')
    const send = (type: string, content: string) => void response.setHeader('content-type', `${type}; charset=utf-8`).end(content)
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost')

    if (request.method === 'GET' && pathname === '/draft-screen/') {
      const account = z.enum(ACCOUNTS).parse(searchParams.get('as') ?? 'ada')
      const initial = firstPage && account === 'ada' && !attempts.has('ada/op-42')
      if (initial) firstPage = false
      return send('text/html', page(initial, built?.html))
    }
    const file = built?.files.get(pathname.slice(1))
    if (request.method === 'GET' && file !== undefined) {
      return send(pathname.endsWith('.css') ? 'text/css' : 'text/javascript', file)
    }
    const module = built === undefined ? MODULES.find((path) => pathname === `/${path}`) : undefined
    if (request.method === 'GET' && module !== undefined) {
      return send('text/javascript', toJavaScript(module, readFileSync(join(APPS, module), 'utf8')))
    }

    const account = z.enum(ACCOUNTS).parse(searchParams.get('as'))
    const drafts = services.get(account)
    if (drafts === undefined) throw new Error('every account has a service')
    if (request.method === 'POST' && pathname === '/save') {
      saveRequests += 1
      const lost = loseAnswer
      loseAnswer = false
      const body: unknown = JSON.parse(await text(request))
      const result = await save(account, drafts, saveRequest.parse(body))
      return lost ? void request.socket.destroy() : send('application/json', JSON.stringify(result))
    }
    const draftId = /^\/drafts\/([\w-]+)$/.exec(pathname)?.[1]
    if (request.method === 'GET' && draftId !== undefined) {
      const draft = await drafts.loadDraft(draftIds.parse(draftId), tracer.begin('draft.load'))
      const pending = held.get(draftId)
      if (pending) {
        held.delete(draftId)
        pending.onHeld?.()
        await pending.released
      }
      return send('application/json', JSON.stringify(draft ?? null))
    }
    response.writeHead(404).end()
  }

  const server = createServer((request, response) => {
    answer(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(400)
      response.end()
    })
  })
  const close = () => new Promise<void>((resolve) => {
    server.close(() => {
      db.close()
      resolve()
    })
    server.closeAllConnections()
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, host, resolve)
  }).catch((error: unknown) => {
    db.close()
    throw error
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the server has no port')

  return {
    url: `http://${host}:${address.port}/draft-screen/`,
    saveRequests: () => saveRequests,
    allow(account, draftId, allowed) {
      if (allowed) grants.add(`${account}/${draftId}`)
      else grants.delete(`${account}/${draftId}`)
    },
    loseNextAnswer: () => {
      loseAnswer = true
    },
    holdNextLoad(draftId, onHeld) {
      const { promise, resolve } = Promise.withResolvers<void>()
      held.set(draftId, { released: promise, ...(onHeld && { onHeld }) })
      return resolve
    },
    saveElsewhere(input) {
      const drafts = services.get('ada')
      if (drafts === undefined) throw new Error('every account has a service')
      return save('ada', drafts, input)
    },
    close,
  }
}

/** The page, with the fields of the generated draft form. */
function page(initial: boolean, html = readFileSync(join(import.meta.dirname, 'index.html'), 'utf8')): string {
  const fields = draftFormFields.map(({ name, label, control, maxLength, required }) => {
    const attributes = `id="${name}" autocomplete="off" maxlength="${maxLength}" readonly${required ? ' required' : ''}`
    return `<label for="${name}">${label}</label>\n  ${control === 'input' ? `<input ${attributes}>` : `<textarea ${attributes}></textarea>`}`
  })
  const document = initial ? html.replace('<body>', '<body data-first-key="op-42">') : html
  return document.replace('<!-- fields -->', () => fields.join('\n  '))
}
