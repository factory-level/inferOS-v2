import { z } from 'zod'

export type ClientName = 'claude' | 'codex'
export type Identity =
  | { state: 'subscription'; sameAccount(current: unknown): boolean }
  | { state: 'unavailable' }
export interface Choice { id: string; resolved?: string; efforts: readonly string[] }

const required = z.string().trim().min(1)
const claudeStatus = z.object({
  loggedIn: z.literal(true), apiProvider: z.literal('firstParty'), authMethod: z.literal('claude.ai'),
  apiKeySource: z.null().optional(), subscriptionType: z.enum(['pro', 'max', 'team', 'enterprise']),
  email: required, orgId: required,
})
const codexStatus = z.object({
  requiresOpenaiAuth: z.literal(true), userId: required,
  account: z.object({
    type: z.literal('chatgpt'), planType: z.enum(['go', 'plus', 'pro', 'prolite', 'promax', 'team', 'business', 'enterprise', 'edu']),
    workspaceName: z.string().nullish(),
  }),
})

/** Compare a second official status with the first without handing any personal fields to Workshop. */
export function clientIdentity(client: ClientName, value: unknown): Identity {
  const schema = client === 'claude' ? claudeStatus : codexStatus
  const initial = schema.safeParse(value)
  if (!initial.success) return { state: 'unavailable' }
  return {
    state: 'subscription',
    sameAccount(current) {
      const next = schema.safeParse(current)
      return next.success && JSON.stringify(next.data) === JSON.stringify(initial.data)
    },
  }
}

const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9.:_/-]{0,100}$/)
const effort = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/)
const bounded = (value: string) => ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value)
const codexModels = z.array(z.object({
  model: name, hidden: z.boolean(),
  supportedReasoningEfforts: z.array(z.object({ reasoningEffort: effort })),
})).transform(items => items.filter(x => !x.hidden).map(x => ({
  id: x.model, efforts: x.supportedReasoningEfforts.map(option => option.reasoningEffort).filter(bounded),
})))
const claudeModels = z.array(z.object({
  value: name, resolvedModel: name.nullish(), supportedEffortLevels: z.array(effort).nullish(),
})).transform(items => items.map(item => ({
  id: item.value, ...(item.resolvedModel && { resolved: item.resolvedModel }),
  efforts: (item.supportedEffortLevels ?? []).filter(bounded),
})))

/** Accept only announced choices. A malformed or ambiguous list never authorizes a turn. */
export function modelChoices(client: ClientName, value: unknown): Choice[] {
  const parsed = (client === 'claude' ? claudeModels : codexModels).safeParse(value)
  if (!parsed.success || new Set(parsed.data.map(choice => choice.id)).size !== parsed.data.length) return []
  return parsed.data
}

/** A missing effort delegates only effort selection. There is no default provider or model. */
export function selectModel(catalog: readonly Choice[], model: string, requested: string | null) {
  const selection = catalog.find(item => item.id === model)
  if (!selection || (requested !== null && !selection.efforts.includes(requested))) return null
  return { model, effort: requested }
}
