/** A promotion that only writes to memory. It shows that an operation takes effect once. Nothing is deployed. */
import { checkCandidate, sha256, type Candidate, type Check, type Trusted } from './gate.ts'

export interface Promotion {
  operationId: string
  name: string
  artifactSha256: string
  revision: string
}

export interface PromotionResult {
  /** `denied` is a repeat whose evidence no longer holds, for example because its approval was revoked. */
  result: 'promoted' | 'already-promoted' | 'conflict' | 'denied' | 'blocked' | 'unavailable'
  check: Check
}

export interface SimulatedPromotions {
  readonly written: readonly Promotion[]
  /** Checks the evidence every time, also for a repeat, and writes at most once per operation. */
  promote(candidate: Candidate, trusted: Trusted): PromotionResult
}

export function createSimulatedPromotions(): SimulatedPromotions {
  const written: Promotion[] = []
  const contents = new Map<string, string>()
  return {
    written,
    promote(candidate, trusted) {
      const check = checkCandidate(candidate, trusted)
      const { operationId, name, revision, base } = candidate
      const content = sha256(JSON.stringify([name, base, revision, check.artifactSha256, check.changesSha256, check.scopeSha256]))
      const earlier = contents.get(operationId)
      if (earlier !== undefined && earlier !== content) return { result: 'conflict', check }
      if (check.result !== 'allowed') return { result: earlier === undefined ? check.result : 'denied', check }
      if (earlier !== undefined) return { result: 'already-promoted', check }
      contents.set(operationId, content)
      written.push({ operationId, name, artifactSha256: check.artifactSha256, revision })
      return { result: 'promoted', check }
    },
  }
}
