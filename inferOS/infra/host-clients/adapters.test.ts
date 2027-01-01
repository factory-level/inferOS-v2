import { readdirSync } from 'node:fs'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeCatalog } from './claude.ts'
import { installDoubles, MODEL } from './client-double.ts'
import { codexCatalog } from './codex.ts'

// The real adapters start a stand-in program. PATH holds nothing else, so no installed client can run.
const CATALOGS = { codex: codexCatalog, claude: claudeCatalog }
// Each test starts several programs, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })
const noUpdate = () => {}
const doubles = installDoubles()
let stop: AbortController

beforeEach(() => {
  doubles.reset()
  stop = new AbortController()
  vi.stubEnv('PATH', doubles.bin)
  vi.stubEnv('HOME', doubles.home)
  vi.stubEnv('TMPDIR', doubles.scratch)
  vi.stubEnv('OPENAI_API_KEY', 'synthetic')
  vi.stubEnv('ANTHROPIC_API_KEY', 'synthetic')
  vi.stubEnv('ANTHROPIC_BASE_URL', 'http://127.0.0.1:1')
})
afterEach(async () => {
  stop.abort()
  await vi.waitFor(() => expect(running()).toEqual([]), 20_000)
  vi.unstubAllEnvs()
})
afterAll(doubles.remove)

function running() {
  return [...new Set(doubles.log().map(({ pid }) => pid))].filter((pid) => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  })
}

describe.each(['codex', 'claude'] as const)('the %s adapter', (client) => {
  const selection = { client, model: MODEL[client].id, effort: 'high' }
  const discover = () => CATALOGS[client](stop.signal)
  const open = async () => (await discover()).start(selection)
  const asked = { client, model: MODEL[client].resolved, effort: 'high' }

  it('sends the chosen model and effort with each of two turns, and no more', async () => {
    const turn = await open()
    expect(turn.selected).toEqual({ ...selection, resolved: MODEL[client].resolved })
    expect(await turn.run('create', noUpdate)).toMatchObject({ increment: 1 })
    expect(await turn.run('edit', noUpdate)).toMatchObject({ increment: 2 })
    await expect(turn.run('edit', noUpdate)).rejects.toThrow('unsupported request')
    expect(doubles.prompts()).toEqual([asked, asked])
  })

  it('starts the client without keys or endpoints, outside the checkout', async () => {
    await (await open()).run('create', noUpdate)
    for (const { env, cwd } of doubles.log()) {
      expect(env.filter((name) => /KEY|TOKEN|URL|PROXY/i.test(name))).toEqual([])
      expect(cwd).toContain(doubles.scratch)
    }
  })

  it('only looks at the account and the models until a turn is asked for', async () => {
    const { offer } = await discover()
    expect(offer.choices).toMatchObject([{ id: MODEL[client].id, efforts: ['low', 'high'] }])
    expect(offer.paidExtras).toBe('unknown')
    expect(doubles.prompts()).toEqual([])
  })

  it.each(['signed-out', 'api-key'] as const)('offers nothing when the account is %s', async (account) => {
    doubles.configure({ account })
    await expect(discover()).rejects.toThrow('sign in on the host')
    expect(doubles.prompts()).toEqual([])
  })

  it.each(['signed-out', 'second', 'api-key'] as const)('asks nothing more once the account is %s', async (account) => {
    const turn = await open()
    await turn.run('create', noUpdate)
    doubles.configure({ account })
    await expect(turn.run('edit', noUpdate)).rejects.toThrow('sign in on the host')
    expect(doubles.prompts()).toEqual([asked])
  })

  it.each(['signed-out', 'second'] as const)('discards an answer if the account is %s by the end of the turn', async (accountAfterPrompt) => {
    const turn = await open()
    doubles.configure({ accountAfterPrompt })
    await expect(turn.run('create', noUpdate)).rejects.toThrow(/^(sign in on the host|client mismatch)$/)
    await expect(turn.run('edit', noUpdate)).rejects.toThrow('unsupported request')
    expect(doubles.prompts()).toEqual([asked])
  })

  it.each([{ model: 'another', effort: 'high' }, { model: MODEL[client].id, effort: 'max' }])('refuses %o, which is not offered', async (change) => {
    const { start } = await discover()
    await expect(start({ client, ...change })).rejects.toThrow('selection unavailable')
    expect(doubles.prompts()).toEqual([])
  })

  it('stops if the client reports another model', async () => {
    doubles.configure({ substitute: 'double-other' })
    await expect(open().then((turn) => turn.run('create', noUpdate))).rejects.toThrow('client mismatch')
  })

  it.each([['reroute', 'client mismatch'], ['tool', /unsupported request|host tools enabled/]] as const)('stops on a %s during the turn', async (turn, reason) => {
    const opened = await open()
    doubles.configure({ turn })
    await expect(opened.run('create', noUpdate)).rejects.toThrow(reason)
  })

  it('stops on a turn that the client reports as failed, without repeating its text or trying again', async () => {
    const turn = await open()
    doubles.configure({ turn: 'fail' })
    const error: unknown = await turn.run('create', noUpdate).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(Error)
    expect(String(error)).not.toContain('synthetic-secret')
    await expect(turn.run('create', noUpdate)).rejects.toThrow('unsupported request')
    expect(doubles.prompts()).toEqual([asked])
  })

  it.each(['close', 'abort'] as const)('ends the client and removes its folder on %s', async (how) => {
    const turn = await open()
    doubles.configure({ turn: 'hold' })
    const answer = expect(turn.run('create', noUpdate)).rejects.toThrow(how === 'abort' ? 'timeout' : 'client stopped')
    await vi.waitFor(() => expect(doubles.prompts()).toEqual([asked]), 20_000)
    if (how === 'abort') stop.abort()
    else turn.close()
    await answer
    await vi.waitFor(() => expect([running(), readdirSync(doubles.scratch)]).toEqual([[], []]), 20_000)
  })

  it('says that the client is unavailable when it is not installed', async () => {
    vi.stubEnv('PATH', doubles.home)
    await expect(discover()).rejects.toThrow(/^unavailable$/)
    await vi.waitFor(() => expect(readdirSync(doubles.scratch)).toEqual([]), 20_000)
  })
})

describe('the Codex plan limit', () => {
  const selection = { client: 'codex', model: MODEL.codex.id, effort: 'low' } as const

  it('refuses a turn once the limit is used up', async () => {
    doubles.configure({ usedPercent: 100 })
    const { offer, start } = await codexCatalog(stop.signal)
    expect(offer.exhausted).toBe(true)
    await expect(start(selection)).rejects.toThrow('check plan limits')
    expect(doubles.prompts()).toEqual([])
  })

  it('refuses the edit when the first turn used it up', async () => {
    const turn = await (await codexCatalog(stop.signal)).start(selection)
    await turn.run('create', noUpdate)
    doubles.configure({ usedPercent: 100 })
    await expect(turn.run('edit', noUpdate)).rejects.toThrow('check plan limits')
    expect(doubles.prompts()).toHaveLength(1)
  })

  it('refuses a turn while a host connector is still on', async () => {
    const turn = await (await codexCatalog(stop.signal)).start(selection)
    doubles.configure({ connectorStaysOn: true })
    await expect(turn.run('create', noUpdate)).rejects.toThrow('host tools enabled')
    expect(doubles.prompts()).toEqual([])
  })
})

it('reports the Claude Code limit as unknown, because the client does not say', async () => {
  expect((await claudeCatalog(stop.signal)).offer.exhausted).toBeNull()
})
