import { expect, it } from 'vitest'
import { binding, claude, codex, hostState } from './fixture.ts'
import { acceptControl, acceptRequest, checkChoice, readHostState, readLimits, readSavedDefault } from './selection.ts'

it('copies only the known fields of the host state', () => {
  const read = readHostState({
    secret: 'x', binding: { ...binding, email: 'x' }, catalogs: [{ ...codex, account: 'x' }, claude],
  })
  expect(read).toEqual({ binding, catalogs: [codex, claude] })
})

it.each([
  ['no binding', { catalogs: [codex, claude] }],
  ['an empty conversation', hostState({ conversation: '' })],
  ['a control character in an ID', hostState({ runId: 'run\n1' })],
  ['a fractional generation', hostState({ accountGeneration: 1.5 })],
  ['a missing client', hostState({}, [codex])],
  ['the same client twice', hostState({}, [codex, codex])],
  ['an unknown client', { binding, catalogs: [codex, { ...claude, client: 'ollama' }] }],
  ['a repeated model', hostState({}, [{ ...codex, choices: [{ id: 'm', efforts: [] }, { id: 'm', efforts: [] }] }, claude])],
  ['a limit that is missing', { binding, catalogs: [codex, { ...claude, exhausted: undefined }] }],
  ['a claim about paid usage', { binding, catalogs: [codex, { ...claude, paidExtras: 'off' }] }],
])('refuses host state with %s', (_name, value) => {
  expect(() => readHostState(value)).toThrow(/^workshop-picker: .* not valid$/)
})

it('keeps refused values out of the error', () => {
  expect(() => readHostState(hostState({ owner: 'private\n' }))).toThrow(/^workshop-picker: binding\.owner is not valid$/)
})

const pick = { client: 'codex', model: 'c-latest', effort: 'high' } as const
it.each([
  ['no-client', { client: '', model: '', effort: '' }, [codex, claude]],
  ['client-unavailable', pick, [{ ...codex, availability: 'unavailable' }, claude]],
  ['quota-exhausted', pick, [{ ...codex, exhausted: true }, claude]],
  ['no-model', { ...pick, model: '' }, [codex, claude]],
  ['model-unavailable', { ...pick, model: 'a-large' }, [codex, claude]],
  ['no-effort', { ...pick, effort: '' }, [codex, claude]],
  ['effort-unsupported', { ...pick, effort: 'max' }, [codex, claude]],
  ['no-effort-levels', { client: 'claude', model: 'a-small', effort: 'high' }, [codex, claude]],
] as const)('names the problem: %s', (problem, choice, catalogs) => {
  expect(checkChoice(readHostState({ binding, catalogs }).catalogs, choice)).toBe(problem)
})

it('accepts an exact selection, also when the limit is unknown', () => {
  expect(checkChoice([codex, claude], pick)).toEqual({ client: 'codex', model: 'c-latest', effort: 'high' })
  expect(checkChoice([codex, claude], { client: 'claude', model: 'a-large', effort: 'max' }))
    .toEqual({ client: 'claude', model: 'a-large', effort: 'max' })
})

it('checks a request again for the host, against its own binding and catalogs', () => {
  const request = { requestId: 'r-1', binding, selection: pick, action: 'edit', startsNewSession: true }
  expect(acceptRequest({ ...request, extra: 1 }, hostState())).toEqual(request)
  for (const changes of [
    { origin: 'http://127.0.0.1:2' }, { runId: 'x' }, { owner: 'x' }, { workspace: 'x' }, { conversation: 'x' }, { accountGeneration: '1' },
  ]) {
    expect(() => acceptRequest(request, hostState(changes))).toThrow('belongs to another binding')
  }
  expect(() => acceptRequest(request, hostState({}, [{ ...codex, exhausted: true }, claude]))).toThrow('refused: quota-exhausted')
  expect(() => acceptRequest({ ...request, action: 'delete' }, hostState())).toThrow('request.action')
  expect(() => acceptRequest({ ...request, selection: { client: 'codex' } }, hostState())).toThrow('selection')
  expect(() => acceptRequest(null, hostState())).toThrow('request')
})

it('refuses a malformed saved default', () => {
  expect(() => readSavedDefault({ origin: 'o', owner: 'w', accountGeneration: 1, selection: { ...pick, client: 'x' } })).toThrow('selection')
  expect(() => readSavedDefault('x')).toThrow('saved default')
})

it('accepts only whole, positive limits', () => {
  expect(readLimits(undefined)).toBeUndefined()
  expect(readLimits({ maxTurns: 2, timeoutMs: 90_000, plan: 'x' })).toEqual({ maxTurns: 2, timeoutMs: 90_000 })
  for (const limits of [{ maxTurns: 0, timeoutMs: 1 }, { maxTurns: 1.5, timeoutMs: 1 }, { maxTurns: 1 }, { maxTurns: 1, timeoutMs: Infinity }, 5]) {
    expect(() => readLimits(limits)).toThrow('limits')
  }
})

it('checks a control again for the host', () => {
  expect(acceptControl({ requestId: 'r-1', action: 'stop', extra: 1 })).toEqual({ requestId: 'r-1', action: 'stop' })
  expect(() => acceptControl({ requestId: 'r-1', action: 'delete' })).toThrow('control.action')
  expect(() => acceptControl({ requestId: '', action: 'stop' })).toThrow('control.requestId')
  expect(() => acceptControl(null)).toThrow('control')
})
