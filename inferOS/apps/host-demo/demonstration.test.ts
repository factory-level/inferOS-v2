import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClientStopped } from '../../infra/host-clients/channel.ts'
import { problem } from './exercise.ts'
import { readOptions, sameTarget } from './main.ts'
import { checkedPress, requirePage } from './panel.ts'
import { providers, scripted, stateFor } from './providers.ts'

const options = ['--client', 'codex', '--model', 'sample-codex', '--effort', 'low', '--out', 'proof']
const manifest = {
  url: 'http://localhost:8980', owner: 'demo01', runId: 'r1', worktreeId: 'work1', workspace: 'W'.repeat(22), candidateCommit: 'a'.repeat(40),
}
const current = { ...manifest, clean: true, current: true, readyAt: 'now', health: 'healthy', mode: 'built' } as const
const adapters = { codex: scripted('codex'), claude: scripted('claude') }
const host = stateFor(manifest, 5, adapters)
const selection = readOptions(options).choice
const request = { requestId: 'r', selection, action: 'create', binding: host.binding, startsNewSession: true }

afterEach(() => vi.unstubAllEnvs())

describe('the counter trial', () => {
  it('never uses an account implicitly', () => {
    expect(readOptions(options).mode).toBe('scripted')
    expect(readOptions([...options, '--subscription']).mode).toBe('subscription')
    expect(() => readOptions([...options, '--manual'])).toThrow('headed')
    expect(() => readOptions(['--subscription'])).toThrow()
    expect(() => readOptions([...options, '--key', 'test'])).toThrow()
  })

  it('refuses to probe outside local development', async () => {
    vi.stubEnv('WORKSHOP_ENVIRONMENT', 'production')
    await expect(providers('subscription', AbortSignal.timeout(500))).rejects.toThrow('development')
  })

  it.each(['codex', 'claude'] as const)('exercises %s with no login and at most two scripted proposals', async client => {
    vi.stubEnv('WORKSHOP_ENVIRONMENT', 'test')
    const clients = await providers('scripted', AbortSignal.timeout(2000))
    const adapter = clients[client]
    if (!adapter) throw new Error('no adapter')
    const turn = await adapter.start({ client, effort: 'low', model: 'sample-' + client })
    expect((await turn.run('create', () => {})).increment).toEqual(1)
    expect((await turn.run('edit', () => {})).increment).toEqual(2)
    await expect(turn.run('edit', () => {})).rejects.toThrow('unsupported')
  })

  it('keeps missing clients unavailable and rejects a different model or action', () => {
    const unavailable = stateFor(manifest, 5, { ...adapters, codex: undefined })
    expect(() => checkedPress({ ...request, binding: unavailable.binding }, unavailable, selection, 'create')).toThrow('unavailable')
    expect(checkedPress(request, host, selection, 'create')).toEqual(request)
    expect(() => checkedPress(request, host, { ...selection, model: 'other' }, 'create')).toThrow('changed')
    expect(() => checkedPress(request, host, selection, 'edit')).toThrow('changed')
    expect(() => checkedPress({ ...request, startsNewSession: false }, host, selection, 'create')).toThrow('changed')
    expect(() => checkedPress(request, stateFor(manifest, 5, adapters), selection, 'create')).toThrow('binding')
  })

  it('cannot follow navigation to a neighbor', () => {
    const page = manifest.url + '/workspace/' + manifest.workspace + '?chat=5'
    expect(() => requirePage(page, host)).not.toThrow()
    const bare = manifest.url + '/workspace/' + manifest.workspace
    expect(() => requirePage(bare, stateFor(manifest, 0, adapters))).not.toThrow()
    expect(() => requirePage(bare, host)).toThrow('chat changed')
    expect(() => requirePage(page + '&agent=2', host)).toThrow('chat changed')
    for (const href of [page + '&chat=5', page + '0', page.replace('8980', '8981'), page.replace('W', 'V')]) {
      expect(() => requirePage(href, host)).toThrow('chat changed')
    }
  })

  it.each(['runId', 'candidateCommit', 'worktreeId', 'owner', 'url'])('checks %s before a commit', key => {
    expect(() => sameTarget(current, { ...current, [key]: 'other' })).toThrow('changed')
  })

  it('shows only recovery codes even if the client error holds private text', () => {
    expect(problem(new ClientStopped('check plan limits'))).toBe('quota-exhausted')
    expect(problem(new Error('client_failed: sign in on the host.'))).toBe('sign-in-required')
    expect(problem(new Error('private'))).toBe('no-answer')
  })
})
