import { describe, expect, it } from 'vitest'
import { findProtectedEdits, protectedBy } from './protected.ts'

describe('protectedBy', () => {
  it.each([
    ['AGENTS.md', 'agent-policy'],
    ['packages/ui/AGENTS.md', 'agent-policy'],
    ['ESCALATION_RULES.md', 'agent-policy'],
    ['docs/CODEOWNERS', 'agent-policy'],
    ['.claude/settings.json', 'agent-policy'],
    ['.codex/hooks/.hidden', 'agent-policy'],
    ['.github/workflows/ci.yml', 'checks'],
    ['.GitHub/workflows/ci.yml', 'checks'],
    ['inferOS/tooling/protected-files/protected.ts', 'checks'],
    ['inferOS/tooling/duplicates/accepted.json', 'checks'],
    ['inferOS/domains/change-approval/index.ts', 'checks'],
    ['vite.config.ts', 'checks'],
    ['pnpm-lock.yaml', 'dependencies'],
    ['packages/router/wrangler.jsonc', 'deployment'],
    ['packages/workshop-shared/src/api.ts', 'interfaces'],
    ['inferOS/domains/drafts/drafts.acceptance.test.ts', 'expectations'],
    ['inferOS/tooling/deep-interfaces/contract.ts', 'checks'],
    ['inferOS/docs/requirements/drafts.md', 'expectations'],
    ['inferOS/apps/draft-form/suggest-title.cases.json', 'expectations'],
    ['inferOS/apps/draft-form/generated.manifest.json', 'generated'],
  ])('protects %s as %s', (path, name) => expect(protectedBy(path)?.name).toBe(name))

  it.each([
    'inferOS/domains/drafts/save.ts', 'inferOS/domains/drafts/save.test.ts', 'inferOS/docs/import-fences.md',
    'packages/ui/src/index.ts', 'inferOS/apps/scripts/a.ts',
  ])('leaves %s open', (path) => expect(protectedBy(path)).toBeUndefined())
})

describe('findProtectedEdits', () => {
  const path = 'inferOS/libs/a.ts'
  const optOut = '  // Stryker disable next-line all: equivalent'

  it('accepts an ordinary edit', () => {
    expect(findProtectedEdits([{ path, before: 'a', after: 'b' }])).toEqual([])
  })

  it.each([
    ['inferOS/domains/places/access.ts', ['critical-cross-user-access', 'critical-location-privacy']],
    ['packages/workshop-backend/src/admin-grants.ts', ['critical-cross-user-access']],
    ['packages/workshop-backend/src/auth/login-flow.ts', ['critical-authentication']],
    ['packages/gatekeeper-github/src/github-api.ts', ['critical-gatekeeper-grant']],
    ['inferOS/infra/location-history/read.ts', ['critical-location-privacy']],
    ['inferOS/infra/drafts/migrations/001.sql', ['critical-stored-data']],
    ['inferOS/domains/drafts/save.ts', []],
    ['packages/workshop-backend/src/grep.ts', []],
  ])('names the critical effects of %s', (file, rules) => {
    expect(findProtectedEdits([{ path: file, before: '', after: 'a' }]).map(({ rule }) => rule)).toEqual(rules)
    // Editing it stays allowed. Only the merge waits.
    expect(protectedBy(file)).toBeUndefined()
  })

  it('reports a new mutation opt-out', () => {
    expect(findProtectedEdits([{ path, before: 'a', after: `${optOut}\na` }])).toMatchObject([{ path, rule: 'mutation-opt-out' }])
  })

  it('accepts one that was already there or only moved', () => {
    expect(findProtectedEdits([{ path, before: optOut, after: `b\n${optOut}` }])).toEqual([])
    expect(findProtectedEdits([
      { path, before: optOut, after: '' },
      { path: 'inferOS/libs/b.ts', before: '', after: optOut },
    ])).toEqual([])
  })

  it('reports a second copy and a changed one', () => {
    expect(findProtectedEdits([{ path, before: optOut, after: `${optOut}\n${optOut}` }])).toHaveLength(1)
    expect(findProtectedEdits([{ path, before: optOut, after: '// Stryker disable all' }])).toHaveLength(1)
  })
})
