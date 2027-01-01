// The process of one attempt. `instance.ts` starts it and sends it one message at a time.
import { toWorker, type Done, type Step } from './protocol.ts'
import { openStore, type TrialStore } from './store.ts'

let store: TrialStore | undefined

// Until it has a claim it belongs to nobody, so it must not outlive whoever started it.
process.once('disconnect', () => {
  if (store === undefined) process.exit(1)
})

process.on('message', (message: unknown) => {
  try {
    const request = toWorker.parse(message)
    if (request.kind === 'open') store = openStore(request.store, request.claim)
    if (store === undefined) throw new Error('the worker has no claim yet')
    process.send?.(request.kind === 'open' ? { kind: 'done', held: true, answer: null, state: store.state() } : perform(store, request.step))
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown'
    process.send?.({ kind: 'failed', code, message: error instanceof Error ? error.message : 'unknown' })
  }
})

function perform(open: TrialStore, step: Step): Done {
  let held = true
  let answer: string | null = null
  switch (step.do) {
    case 'write': open.write(step.key, step.value); break
    case 'expect': held = open.read(step.key) === step.value; break
    case 'call': answer = open.call(step.service, step.operation) ?? null; break
    case 'revoke': open.revoke(step.grant); break
    case 'look': break
    case 'exit': process.exit(7)
    case 'hang':
      process.on('SIGTERM', () => undefined)
      for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_000)
    case 'fill-memory': {
      const hoard: number[][] = []
      for (;;) hoard.push(Array.from({ length: 10_000 }, (_, index) => index + hoard.length + 0.5))
    }
  }
  return { kind: 'done', held, answer, state: open.state() }
}
