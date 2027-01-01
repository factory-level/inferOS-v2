import { randomUUID } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { decisionEvent, type DecisionEvent, type DecisionMetric, type TraceSink, type TraceSources } from '../../libs/decision-trace/index.ts'

/** The real clock and random IDs. */
export const systemSources = (sink: TraceSink): TraceSources =>
  ({ now: () => performance.now(), newId: () => randomUUID(), sink })

export function createMemorySink(): TraceSink & { events: DecisionEvent[] } {
  const events: DecisionEvent[] = []
  return { events, write: (event) => void events.push(event) }
}

/** One structured log entry per event, in the shape of upstream's logger. */
export const createLogSink = (log: (entry: DecisionEvent & { component: string }) => void): TraceSink =>
  ({ write: (event) => log({ component: 'inferos.decision-trace', ...event }) })

export const createMetricSink = (record: (metric: DecisionMetric) => void): TraceSink => ({
  write: ({ correlationId: _id, retryOf: _retryOf, sequence: _sequence, ...metric }) => record(metric),
})

/** Appends one JSON line per event to a file. */
export const createExportSink = (path: string): TraceSink =>
  ({ write: (event) => appendFileSync(path, `${JSON.stringify(event)}\n`) })

/** Throws if the file is missing, empty or holds anything that is not an event. */
export function readExport(path: string): DecisionEvent[] {
  const lines = readFileSync(path, 'utf8').split('\n').filter((line) => line !== '')
  if (lines.length === 0) throw new Error('the export holds no events')
  return lines.map((line) => decisionEvent.parse(JSON.parse(line)))
}
