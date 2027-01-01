/**
 * Stands in for the installed `codex` and `claude` programs, so the real adapters can be tested with no client,
 * account or network. It speaks only the parts of each protocol that the adapters use. Those parts are copied
 * from the adapters' own schemas, so a pass does not prove that an installed client still speaks them.
 * It loads no packages, because a test starts it several times. `installDoubles` checks its settings and log.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

export const MODEL = { codex: { id: 'double-codex', resolved: 'double-codex' }, claude: { id: 'small', resolved: 'double-claude-1' } } as const
const EFFORTS = ['low', 'high']
const design = (turn: number) => JSON.stringify({
  title: 'Synthetic counter', label: turn === 1 ? 'Add one' : 'Add two', increment: turn === 1 ? 1 : 2, color: 'blue',
})

const record = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null ? { ...value } : {}
const parse = (text: string) => {
  const value: unknown = JSON.parse(text)
  return record(value)
}

/** Runs as the child process. */
export function play() {
  const [, program = '', ...args] = process.argv
  const bin = dirname(program)
  const client = basename(program)
  const file = join(bin, 'settings.json')
  const now = () => parse(readFileSync(file, 'utf8'))
  const seen = { pid: process.pid, client, args, env: Object.keys(process.env).toSorted(), cwd: process.cwd() }
  const note = (extra: { prompt?: { model: unknown; effort: unknown } } = {}) => appendFileSync(join(bin, 'log'), JSON.stringify({ ...seen, ...extra }) + '\n')
  const say = (...messages: unknown[]) => { for (const message of messages) console.log(JSON.stringify(message)) }
  const begin = (model: unknown, effort: unknown) => {
    note({ prompt: { model, effort } })
    const current = now()
    if (current['accountAfterPrompt']) writeFileSync(file, JSON.stringify({ ...current, account: current['accountAfterPrompt'] }))
    return current
  }
  note()
  if (args[0] === 'auth') return say(claudeAccount(now()['account']))
  let turns = 0
  const lines = createInterface({ input: process.stdin })

  if (client === 'codex') {
    lines.on('line', (line) => {
      const { id, method, params } = parse(line)
      const asked = record(params)
      if (id === undefined) return
      const reply = (result: unknown) => say({ id, result })
      if (method === 'account/read') return reply(codexAccount(now()['account']))
      if (method === 'model/list') {
        return reply({ data: [{ model: MODEL.codex.id, hidden: false, supportedReasoningEfforts: EFFORTS.map((reasoningEffort) => ({ reasoningEffort })) }], nextCursor: null })
      }
      if (method === 'account/rateLimits/read') {
        return reply({ rateLimits: { spendControlReached: null, rateLimitReachedType: null, primary: { usedPercent: now()['usedPercent'] } } })
      }
      if (method === 'mcpServerStatus/list') {
        const off = args.includes('mcp_servers.synthetic.enabled=false') && !now()['connectorStaysOn']
        return reply({ data: [{ name: 'synthetic', runtimeStatus: off ? 'disabled' : 'connected', tools: off ? {} : { run: {} }, resources: [], resourceTemplates: [] }], nextCursor: null })
      }
      if (method === 'thread/start') {
        return reply({
          thread: { id: 'thread-1' }, model: now()['substitute'] ?? asked['model'], modelProvider: 'openai', approvalPolicy: 'never',
          sandbox: { type: 'readOnly', networkAccess: false },
        })
      }
      if (method !== 'turn/start') return reply({})
      const { turn } = begin(asked['model'], asked['effort'])
      const where = { threadId: 'thread-1', turnId: `turn-${++turns}` }
      reply({ turn: { id: where.turnId } })
      const end = (status: string) => say({ method: 'turn/completed', params: { threadId: where.threadId, turn: { id: where.turnId, status } } })
      if (turn === 'hold') return
      if (turn === 'tool') say({ method: 'item/started', params: { ...where, item: { type: 'commandExecution' } } })
      if (turn === 'reroute') say({ method: 'model/rerouted', params: where })
      if (turn === 'fail') return end('failed')
      say({ method: 'item/completed', params: { ...where, item: { type: 'agentMessage', text: design(turns) } } })
      end('completed')
    })
    return
  }

  const option = (name: string) => args[args.indexOf(name) + 1] ?? ''
  lines.on('line', (line) => {
    if (parse(line)['type'] === 'control_request') {
      const models = [{ value: MODEL.claude.id, resolvedModel: MODEL.claude.resolved, supportedEffortLevels: EFFORTS }]
      return say({ type: 'control_response', response: { request_id: 'catalog', subtype: 'success', response: { models } } })
    }
    const { turn, substitute } = begin(option('--model'), option('--effort'))
    turns += 1
    if (turn === 'hold') return
    const session = { session_id: 'session-1' }
    const model = substitute ?? option('--model')
    say({ type: 'system', subtype: 'init', ...session, model, tools: turn === 'tool' ? ['Bash'] : [], mcp_servers: [], permissionMode: 'dontAsk' })
    if (turn === 'fail') return say({ type: 'result', subtype: 'success', is_error: true, ...session, result: 'synthetic-secret', permission_denials: [] })
    say(
      { type: 'assistant', ...session, message: { model: turn === 'reroute' ? 'double-other' : model, content: [{ type: 'text' }] } },
      { type: 'result', subtype: 'success', is_error: false, ...session, result: design(turns), permission_denials: [] },
    )
  })
}

function codexAccount(state: unknown) {
  if (state === 'signed-out') return { requiresOpenaiAuth: true, userId: null, account: null }
  const details = state === 'api-key' ? { type: 'apiKey' } : { type: 'chatgpt', planType: 'plus' }
  return { requiresOpenaiAuth: true, userId: `synthetic-${String(state)}`, account: details }
}

function claudeAccount(state: unknown) {
  if (state === 'signed-out') return { loggedIn: false }
  const login = { loggedIn: true, apiProvider: 'firstParty', email: `${String(state)}@invalid.test`, orgId: 'synthetic' }
  return state === 'api-key' ? { ...login, authMethod: 'console', subscriptionType: null } : { ...login, authMethod: 'claude.ai', subscriptionType: 'pro' }
}
