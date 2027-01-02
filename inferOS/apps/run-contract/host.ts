/**
 * Plays everybody around the contract in a throwaway folder. The files are real. The processes, the
 * sessions and the Gatekeeper calls are not: nothing is started and nobody is contacted.
 */
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  apply, assess, emptyBook, findRun,
  type Effect, type Operation, type RefusalCode, type Request, type Role, type RunManifest, type Scope, type Verdict,
} from '../../libs/workshop-run/index.ts'

const NOTES = 'notes.txt'
const DEVELOPER_NOTES = 'kept by the developer\n'

type Step = { by: Role } & Operation

export interface Host {
  /** What happened, one line each. */
  log: readonly string[]
  create(manifest: RunManifest): void
  /** Sends a request that has to be accepted. Throws if it is not. */
  must(runId: string, step: Step): void
  /** Sends a request that has to be refused with `code`. Throws if it is not. `change` misdirects it. */
  refused(code: RefusalCode, runId: string, step: Step, change?: Partial<Scope>): void
  /** The same for a run that may not be created. */
  cannotCreate(code: RefusalCode, manifest: RunManifest): void
  assess(runId: string): Verdict
  /** Throws if developer state changed or an ended run left its own state behind. */
  checkFiles(): void
}

export function openHost(root: string): Host {
  let book = emptyBook
  const log: string[] = []

  const carryOut = (effect: Effect): string => {
    switch (effect.do) {
      case 'seed-attempt-state':
        cpSync(join(root, effect.from), join(root, effect.to), { recursive: true })
        // The attempt changes its copy at once, so that a shared folder would show.
        appendFileSync(join(root, effect.to, NOTES), 'changed by the attempt\n')
        return `copied ${effect.from} to ${effect.to}`
      case 'delete-attempt-state':
        rmSync(join(root, effect.path), { recursive: true, force: true })
        return `deleted ${effect.path}`
      case 'start-processes':
        return `would start on ports ${effect.ports.workshop} and ${effect.ports.bridge}`
      case 'stop-processes':
        return 'would stop the processes'
      case 'end-session':
        return `would end ${effect.sessionRef}`
    }
  }

  const send = (request: Request, subject: string): RefusalCode | 'accepted' => {
    const outcome = apply(book, request)
    const line = `${request.by} ${request.op} ${subject}`
    if (!outcome.ok) {
      log.push(`refused  ${line}: ${outcome.code} (${outcome.detail})`)
      return outcome.code
    }
    book = outcome.book
    log.push(`ok       ${line}`, ...outcome.effects.map((effect) => `           ${carryOut(effect)}`))
    return 'accepted'
  }

  const sendTo = (runId: string, step: Step, change: Partial<Scope> = {}) => {
    const run = findRun(book, runId)
    if (!run) throw new Error(`${runId} was not created`)
    const scope = { runId, attemptId: run.manifest.attemptId, owner: run.manifest.owner, ...change }
    return send({ ...step, ...scope }, `${scope.runId}/${scope.attemptId}`)
  }

  const expectAnswer = (expected: RefusalCode | 'accepted', found: RefusalCode | 'accepted', what: string): void => {
    if (found !== expected) throw new Error(`${what}: expected ${expected}, got ${found}`)
  }

  return {
    log,
    create(manifest) {
      expectAnswer('accepted', send({ op: 'create', by: 'developer', manifest }, manifest.runId), 'create')
      const folder = join(root, manifest.paths.durable)
      if (existsSync(folder)) return
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, NOTES), DEVELOPER_NOTES)
    },
    must: (runId, step) => expectAnswer('accepted', sendTo(runId, step), step.op),
    refused: (code, runId, step, change) => expectAnswer(code, sendTo(runId, step, change), step.op),
    cannotCreate: (code, manifest) => expectAnswer(code, send({ op: 'create', by: 'developer', manifest }, manifest.runId), 'create'),
    assess: (runId) => assess(book, runId),
    checkFiles() {
      for (const { manifest: { runId, paths }, status } of book.runs) {
        const isKept = readFileSync(join(root, paths.durable, NOTES), 'utf8') === DEVELOPER_NOTES
        if (!isKept) throw new Error(`${runId} changed developer state`)
        const isOver = status === 'stopped' || status === 'cancelled'
        if (isOver && existsSync(join(root, paths.attempt))) throw new Error(`${runId} left its state behind`)
      }
    },
  }
}
