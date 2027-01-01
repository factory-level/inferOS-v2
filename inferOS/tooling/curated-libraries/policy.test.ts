import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { it } from 'vitest'
import { git, gitEnv } from '../git.ts'
import { createTemporaryFolder } from '../shared/files.ts'
import { protectedBy } from '../protected-files/protected.ts'
import { CATALOG, decide, InvalidRecord, parseCatalog, parseUse } from './policy.ts'

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
const sample = parseUse(read('./request.example.json'))
const entry = {
  use: sample, status: 'active', owner: 'example-team', reviewBy: '2030-06-01',
  reviewPR: 123, guidance: 'Only calculate distance offline.',
}
const catalog = (...entries: unknown[]) => parseCatalog({ schemaVersion: 1, entries })
const now = Date.parse('2030-05-31T23:59:59Z')

it('validates the checked-in catalog and keeps it under human review', () => {
  parseCatalog(read('./catalog.json'))
  assert.equal(protectedBy(CATALOG)?.name, 'checks')
})

it('asks for one review for a new use, and recognizes a matching approved scope', () => {
  assert.equal(decide(catalog(), sample, now).result, 'review')
  const match = decide(catalog(entry), sample, now)
  assert.equal(match.result, 'match')
  assert.equal(match.reviewPR, 123)
})

it('requires review when the requested release, context, license or capabilities change', () => {
  for (const change of [
    { version: '1.0.1' }, { entry: './extra' }, { target: 'apps' }, { runtime: 'node' },
    { license: 'Apache-2.0' }, { purpose: 'another-use' }, { capabilities: ['read-location'] },
    { target: 'gadget-server', bundleSha256: 'a'.repeat(64) },
  ]) {
    assert.equal(decide(catalog(entry), parseUse({ ...sample, ...change }), now).result, 'review')
  }
})

it('keeps client, server and blueprint bundles separate and binds the actual bytes', () => {
  const use = parseUse({ ...sample, target: 'gadget-client', runtime: 'browser', bundleSha256: 'a'.repeat(64) })
  const records = catalog({ ...entry, use })
  assert.equal(decide(records, use, now).result, 'match')
  for (const change of [
    { target: 'blueprint-client' }, { target: 'gadget-server', runtime: 'worker' }, { bundleSha256: 'b'.repeat(64) },
  ]) {
    assert.equal(decide(records, parseUse({ ...use, ...change }), now).result, 'review')
  }
})

it('compares capability sets independently of their order', () => {
  const use = parseUse({ ...sample, capabilities: ['read-location', 'draw'] })
  const reverse = parseUse({ ...sample, capabilities: ['draw', 'read-location'] })
  assert.equal(decide(catalog({ ...entry, use }), reverse, now).result, 'match')
})

it('blocks changed integrity, deprecated scopes and a revocation on any target of the release', () => {
  const changed = parseUse({ ...sample, integrity: 'sha512-' + 'A'.repeat(86) + '==' })
  assert.equal(decide(catalog(entry), changed, now).result, 'blocked')
  assert.equal(decide(catalog({ ...entry, status: 'deprecated' }), sample, now).result, 'blocked')
  const revoked = { ...entry, use: { ...sample, target: 'apps' }, status: 'revoked' }
  assert.equal(decide(catalog(entry, revoked), sample, now).result, 'blocked')
})

it('expires at midnight UTC and cannot silently renew', () => {
  assert.equal(decide(catalog(entry), sample, Date.parse('2030-06-01T00:00:00Z')).result, 'review')
  assert.throws(() => decide(catalog(entry), sample, NaN), InvalidRecord)
})

it('rejects malformed inputs, self-approval fields and ambiguous records', () => {
  for (const change of [
    { version: '^1.0.0' }, { name: '*' }, { entry: './../other' }, { registry: 'https://example.invalid/' },
    { integrity: 'sha512-invalid' }, { capabilities: ['draw', 'draw'] }, { approved: true },
    { target: 'gadget-server' }, { target: 'gadget-client', bundleSha256: 'a'.repeat(64) },
  ]) assert.throws(() => parseUse({ ...sample, ...change }), InvalidRecord)
  assert.throws(() => catalog(entry, entry), InvalidRecord)
  assert.throws(() => catalog(entry, { ...entry, use: { ...sample, license: 'ISC' } }), InvalidRecord)
  assert.throws(() => catalog({ ...entry, reviewBy: '2030-02-30' }), InvalidRecord)
  assert.throws(() => catalog({ ...entry, reviewPR: 0 }), InvalidRecord)
  assert.throws(() => catalog({ ...entry, status: 'pending' }), InvalidRecord)
})

it('never treats a candidate catalog as its own authority', () => {
  const fixture = createTemporaryFolder('curated-libraries-')
  const { root, put } = fixture
  const cli = fileURLToPath(new URL('./cli.ts', import.meta.url))
  const check = () => spawnSync(process.execPath, [cli, 'check', 'request.json'], {
    cwd: root, encoding: 'utf8', env: gitEnv(),
  })
  try {
    git(root, ['init', '-q'])
    put('request.json', JSON.stringify(sample))
    assert.equal(check().status, 2)
    put(CATALOG, JSON.stringify({ schemaVersion: 1, entries: [] }))
    git(root, ['add', CATALOG])
    git(root, ['-c', 'user.name=Example', '-c', 'user.email=example@example.invalid', 'commit', '-qm', 'Base'])
    git(root, ['update-ref', 'refs/remotes/origin/main', 'HEAD'])
    put(CATALOG, JSON.stringify({ schemaVersion: 1, entries: [entry] }))
    const result = check()
    assert.equal(result.status, 1)
    assert.match(result.stdout, /"result":"review"/)
  } finally {
    fixture.remove()
  }
})
