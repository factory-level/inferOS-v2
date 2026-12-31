import { describe, expect, it } from 'vitest'
import { saveReminder, type Reminder, type ReminderSource } from './save-reminder.ts'

const VALID = { id: 'r1', title: 'Stand up', minutesBefore: 10 }

const SOURCES: { source: ReminderSource; wrap: (reminder: unknown) => unknown }[] = [
  { source: 'model-output', wrap: (reminder) => ({ reminder }) },
  { source: 'external-json', wrap: (data) => ({ data, requestId: 'added by the sender' }) },
  { source: 'stored-record', wrap: (reminder) => ({ version: 1, reminder }) },
]

const MALFORMED: [name: string, reminder: unknown][] = [
  ['a wrong type', { ...VALID, minutesBefore: '10' }],
  ['a missing field', { id: 'r1', title: 'Stand up' }],
  ['an extra field', { ...VALID, admin: true }],
  ['a value out of range', { ...VALID, minutesBefore: -1 }],
  ['a blank title', { ...VALID, title: '   ' }],
  ['no reminder', null],
]

function recordingStore() {
  const written: Reminder[] = []
  return { written, write: (reminder: Reminder) => { written.push(reminder) } }
}

describe.each(SOURCES)('saveReminder from $source', ({ source, wrap }) => {
  it('writes valid input once', () => {
    const store = recordingStore()
    expect(saveReminder(source, JSON.stringify(wrap(VALID)), store)).toEqual({ ok: true, reminder: VALID })
    expect(store.written).toEqual([VALID])
  })

  it.each(MALFORMED)('rejects %s before any write', (_, reminder) => {
    const store = recordingStore()
    expect(saveReminder(source, JSON.stringify(wrap(reminder)), store).ok).toBe(false)
    expect(store.written).toEqual([])
  })

  it.each(['', 'Sure! Here is the reminder:', '{"reminder":', '[]'])('rejects the text %j before any write', (text) => {
    const store = recordingStore()
    expect(saveReminder(source, text, store).ok).toBe(false)
    expect(store.written).toEqual([])
  })
})

it('rejects a stored record from an unknown version', () => {
  const store = recordingStore()
  expect(saveReminder('stored-record', JSON.stringify({ version: 2, reminder: VALID }), store)).toEqual({
    ok: false, problems: ['version: invalid_value'],
  })
  expect(store.written).toEqual([])
})

it('does not repeat rejected values in its problems', () => {
  const result = saveReminder('external-json', JSON.stringify({ data: { ...VALID, minutesBefore: 'private' } }), recordingStore())
  expect(result).toEqual({ ok: false, problems: ['data.minutesBefore: invalid_type'] })
})
