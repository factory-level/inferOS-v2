// Collects what `decideRelease` needs to know about a pull request. The rule itself is in
// domains/change-approval. Runs from a bare checkout in CI, so nothing here may import an npm package.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decideRelease, type CheckStatus, type Current, type Release, type Scope } from '../../domains/change-approval/index.ts'
import { git } from '../git.ts'
import { readCount, readList, readRecord, readString } from '../read-json.ts'
import { createTemporaryFolder } from '../shared/files.ts'
import { findSigned, listScope, readSignedDecision, type SignedDecision } from './signature.ts'

const APPROVALS = 'inferOS/tooling/protected-files/approvals'

/** What decides whether an approval counts. A change here ends the approvals given before it. */
const POLICY = [
  'ESCALATION_RULES.md', 'inferOS/domains/change-approval', 'inferOS/tooling/protected-files',
  '.github/workflows/inferOS-workflow-03-change-approval.yml',
]

/** The checks that must have passed on the head. The job that runs this one can't wait for itself. */
export const REQUIRED_CHECKS = [
  'Lint', 'Build and test', 'inferOS-workflow-03-import-fences (imports)', 'inferOS-workflow-11-one-pipeline',
] as const

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** Works out the full scope of merging `head` into `base`, both of which have to be in this repository. */
export function describeMerge(root: string, target: Pick<Scope, 'repository' | 'pullRequest' | 'baseBranch' | 'base' | 'head'>): Scope {
  const commit = (name: string) => git(root, ['rev-parse', '--verify', '--end-of-options', `${name}^{commit}`])
  const base = commit(target.base)
  const head = commit(target.head)
  const policy = git(root, ['ls-tree', '-r', '-z', '--full-tree', base, '--', ...POLICY])
  if (policy === '') throw new Error('the base commit has no approval rules')
  // Plumbing, so that nobody's Git settings change the digest.
  const diff = git(root, ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', git(root, ['merge-base', base, head]), head])
  return { ...target, action: 'merge', base, head, diffDigest: sha256(diff), policyDigest: sha256(policy) }
}

/** The same scope always gives the same request, and any other scope another one. */
export const identify = (scope: Scope): string => sha256(JSON.stringify(listScope(scope)))

/**
 * Picks the decision that counts for this scope. A refusal outranks an approval, and a decision about
 * another scope only explains why there is none for this one.
 */
export function chooseDecision(signed: readonly SignedDecision[], scope: Scope): SignedDecision | undefined {
  const rank = ({ decision, authority }: SignedDecision) => {
    if (authority !== 'active') return authority === 'revoked' ? 3 : 4
    if (identify(decision.scope) !== identify(scope)) return 2
    return decision.verdict === 'approve-once' ? 1 : 0
  }
  return signed.toSorted((a, b) => rank(a) - rank(b) || b.decision.decidedAt.localeCompare(a.decision.decidedAt))[0]
}

export interface Evidence {
  base: string
  head: string
  /** Reads the rest and applies the rule. Throws when something could not be read. */
  decide(): Release
}

/**
 * Reads GitHub's answers, saved in `folder` by the workflow. `root` has the live tip of the base
 * branch checked out. `eventHead` is the commit this run reports on.
 */
export function readEvidence(root: string, folder: string, eventHead: string | undefined): Evidence {
  const read = (name: string): unknown => JSON.parse(readFileSync(join(folder, name), 'utf8'))
  const pull = readRecord(read('pull.json'), 'pull.json')
  const target = readRecord(pull['base'], 'base')
  const base = git(root, ['rev-parse', 'HEAD'])
  const head = readString(readRecord(pull['head'], 'head')['sha'], 'head.sha')
  if (head !== eventHead) throw new Error('the pull request has a newer commit than this run')
  return { base, head, decide }

  function decide(): Release {
    const scope = describeMerge(root, {
      repository: readString(readRecord(target['repo'], 'base.repo')['full_name'], 'base.repo.full_name'),
      pullRequest: readCount(pull['number'], 'number'),
      baseBranch: readString(target['ref'], 'base.ref'), base, head,
    })
    const chosen = chooseDecision(readDecisions(root, base, readComments(read('comments.json'), pull['comments'])), scope)
    return decideRelease({ id: identify(scope), scope }, chosen?.decision, {
      scope,
      authority: chosen?.authority ?? 'unknown',
      requiredChecks: readChecks(read('checks.json')),
      consumption: readConsumption(pull),
    })
  }
}

/** GitHub records that a merge happened, and merges a pull request once. */
function readConsumption({ state, merged }: Record<string, unknown>): Current['consumption'] {
  if (merged === true) return 'completed'
  return state === 'open' && merged === false ? 'unused' : 'unknown'
}

/** The text of each comment. `expected` is how many GitHub says there are. */
function readComments(pages: unknown, expected: unknown): string[] {
  const comments = readList(pages, 'comments.json').flatMap((page) => readList(page, 'a page of comments'))
  if (comments.length < readCount(expected, 'comments')) throw new Error('some comments are missing')
  return comments.map((comment) => readString(readRecord(comment, 'a comment')['body'], 'body'))
}

/** Reads the keys from the base commit, so that a pull request can't register its own. */
function readDecisions(root: string, base: string, comments: readonly string[]): SignedDecision[] {
  const register = createTemporaryFolder('inferos-register-')
  try {
    for (const name of ['allowed-signers', 'revoked-keys']) {
      register.put(name, `${git(root, ['show', `${base}:${APPROVALS}/${name}`])}\n`)
    }
    const files = { allowedSigners: join(register.root, 'allowed-signers'), revokedKeys: join(register.root, 'revoked-keys') }
    return comments.flatMap(findSigned)
      .map(({ statement, signature }) => readSignedDecision(statement, signature, files))
      .filter((signed) => signed !== undefined)
  } finally {
    register.remove()
  }
}

function readChecks(pages: unknown): Record<string, CheckStatus> {
  const answers = readList(pages, 'checks.json').map((page) => readRecord(page, 'a page of checks'))
  const runs = answers.flatMap((page) => readList(page['check_runs'], 'check_runs')).map((run) => readRecord(run, 'a check'))
  if (answers.length === 0 || runs.length < readCount(answers[0]?.['total_count'], 'total_count')) throw new Error('some checks are missing')
  return Object.fromEntries(REQUIRED_CHECKS.map((name) => [name, statusOf(runs.filter((run) => run['name'] === name))]))
}

/** Two jobs can share a name, so every one of them has to pass. */
function statusOf(runs: readonly Record<string, unknown>[]): CheckStatus {
  const own = runs.filter((run) => readRecord(run['app'], 'app')['slug'] === 'github-actions')
  if (own.length === 0) return 'missing'
  if (own.some((run) => run['status'] !== 'completed')) return 'pending'
  return own.every((run) => run['conclusion'] === 'success') ? 'passed' : 'failed'
}
