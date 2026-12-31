import { z } from 'zod'
import type { Usage } from '../../domains/agent-budget/index.ts'

export const clientNames = ['claude', 'codex'] as const
export type ClientName = (typeof clientNames)[number]

export type ClientReport = { usage: Usage; failed: boolean; lastMessage?: string | undefined }

type Client = {
  /** The prompt goes to standard input, so it never shows up in the process list. */
  command: (extraArgs: readonly string[], remainingCostUsd: number | undefined) => string[]
  /** Output that is missing, cut off or unexpected gives unknown usage, not an error. */
  read: (stdout: string) => ClientReport
}

const claudeResult = z.object({
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  total_cost_usd: z.number().nonnegative().optional().catch(undefined),
  usage: z.object({
    input_tokens: z.number().nonnegative(),
    output_tokens: z.number().nonnegative(),
    cache_creation_input_tokens: z.number().nonnegative().default(0),
    cache_read_input_tokens: z.number().nonnegative().default(0),
  }).optional().catch(undefined),
})

const codexEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('turn.completed'),
    // `input_tokens` already includes cached input, and `output_tokens` includes reasoning.
    usage: z.object({ input_tokens: z.number().nonnegative(), output_tokens: z.number().nonnegative() }).optional().catch(undefined),
  }),
  z.object({ type: z.literal('turn.failed') }),
  z.object({ type: z.literal('item.completed'), item: z.object({ type: z.literal('agent_message'), text: z.string() }) }),
])

export const clients: Record<ClientName, Client> = {
  claude: {
    command: (extraArgs, remainingCostUsd) => [
      'claude', '-p', '--output-format', 'json', '--permission-mode', 'acceptEdits',
      ...(remainingCostUsd === undefined ? [] : ['--max-budget-usd', String(remainingCostUsd)]),
      ...extraArgs,
    ],
    read: (stdout) => {
      const parsed = claudeResult.safeParse(parseJson(stdout))
      if (!parsed.success) return { usage: {}, failed: false }
      const { is_error, result, total_cost_usd, usage } = parsed.data
      const tokens = usage && usage.input_tokens + usage.output_tokens +
        usage.cache_creation_input_tokens + usage.cache_read_input_tokens
      return { usage: { costUsd: total_cost_usd, tokens }, failed: is_error === true, lastMessage: result }
    },
  },
  codex: {
    // Codex has no cost limit and reports no cost. No `--sandbox` here: it would switch off the
    // project's own permission profile (law 01). Without a profile, Codex only reads.
    command: (extraArgs) => ['codex', 'exec', '--json', ...extraArgs, '-'],
    read: (stdout) => {
      let tokens: number | undefined
      let failed = false
      let lastMessage: string | undefined
      for (const line of stdout.split('\n')) {
        const event = codexEvent.safeParse(parseJson(line))
        if (!event.success) continue
        if (event.data.type === 'turn.failed') failed = true
        else if (event.data.type === 'item.completed') lastMessage = event.data.item.text
        else if (event.data.usage) tokens = (tokens ?? 0) + event.data.usage.input_tokens + event.data.usage.output_tokens
      }
      return { usage: { tokens }, failed, lastMessage }
    },
  },
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
