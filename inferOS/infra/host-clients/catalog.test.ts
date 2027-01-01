import { describe, expect, it } from 'vitest'
import { clientIdentity, modelChoices, selectModel } from './catalog.ts'

const example = {
  loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'pro',
  email: 'example@invalid.test', orgId: 'test-group', extra: 'not for display',
}
const chatgpt = {
  account: { type: 'chatgpt', planType: 'plus', email: 'sample@invalid.test' },
  userId: 'example-user', requiresOpenaiAuth: true,
}

describe('host account status', () => {
  it('compares the active account in memory without serializing its details', () => {
    for (const [provider, original, substitute] of [
      ['claude', example, { ...example, email: 'other@invalid.test' }],
      ['codex', chatgpt, { ...chatgpt, userId: 'changed' }],
    ] as const) {
      const status = clientIdentity(provider, original)
      expect(status.state).toBe('subscription')
      if (status.state !== 'subscription') throw new Error('expected a signed-in example')
      expect(status.sameAccount(original)).toBe(true)
      expect(status.sameAccount(substitute)).toBe(false)
      expect(status.sameAccount(null)).toBe(false)
      expect(JSON.stringify(status)).toBe('{"state":"subscription"}')
    }
  })
  it.each([
    { ...example, loggedIn: false },
    { ...example, authMethod: 'console' },
    { ...example, apiProvider: 'thirdParty' },
    { ...example, apiKeySource: 'environment' },
    { ...example, subscriptionType: null },
    { ...example, email: '' },
    {},
  ])('declines absent or ambiguous Claude subscription proof', value => {
    expect(clientIdentity('claude', value).state).not.toBe('subscription')
  })
  it.each([
    { account: null },
    { ...chatgpt, account: { type: 'apiKey' } },
    { ...chatgpt, account: { type: 'amazonBedrock' } },
    { ...chatgpt, account: { type: 'chatgpt', planType: 'unknown' } },
    { ...chatgpt, userId: null },
    { ...chatgpt, requiresOpenaiAuth: false },
  ])('refuses another Codex billing path and unidentifiable accounts', value => {
    expect(clientIdentity('codex', value).state).not.toBe('subscription')
  })
})

describe('choose a model from a single current catalog', () => {
  const models = [{ model: 'test-model', hidden: false, supportedReasoningEfforts: [
    { reasoningEffort: 'low' }, { reasoningEffort: 'high' },
  ] }]
  it('keeps choices that the client exposes without exposing the rest of the response', () => {
    const catalog = modelChoices('codex', [...models, { ...models[0], model: 'hidden', hidden: true }])
    expect(catalog).toEqual([{ id: 'test-model', efforts: ['low', 'high'] }])
    expect(selectModel(catalog, 'test-model', 'high')).toEqual({ model: 'test-model', effort: 'high' })
    expect(selectModel(catalog, 'test-model', 'medium')).toBeNull()
    expect(selectModel(catalog, 'hidden', 'low')).toBeNull()
  })
  it('never guesses a supported effort or maps a shorthand name to an unreported model', () => {
    const catalog = modelChoices('claude', [{ value: 'demo', displayName: 'Example' }])
    expect(catalog).toEqual([{ id: 'demo', efforts: [] }])
    expect(selectModel(catalog, 'demo', 'high')).toBeNull()
    expect(selectModel(catalog, 'demo', null)).toEqual({ model: 'demo', effort: null })
    expect(selectModel(catalog, 'other', null)).toBeNull()
  })
  it('rejects duplicates and incomplete responses', () => {
    expect(modelChoices('codex', [models[0], ...models])).toEqual([])
    expect(modelChoices('codex', [{ model: 'new' }])).toEqual([])
    expect(modelChoices('claude', [{ value: '--argument' }])).toEqual([])
    expect(modelChoices('claude', [{ value: 'model name' }])).toEqual([])
  })
  it('records an alias and restricts the pilot to bounded effort levels', () => {
    expect(modelChoices('claude', [{
      value: 'default', resolvedModel: 'demo-1', supportedEffortLevels: ['low', 'ultracode'],
    }])).toEqual([{ id: 'default', resolved: 'demo-1', efforts: ['low'] }])
    expect(modelChoices('codex', [{
      model: 'test', hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'persistent' }, { reasoningEffort: 'low' }],
    }])).toEqual([{ id: 'test', efforts: ['low'] }])
  })
})
