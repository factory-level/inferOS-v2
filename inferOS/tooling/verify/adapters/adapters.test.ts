import { describe, expect, it } from 'vitest'
import { verifyArchive } from '../gitleaks.ts'
import { compareWithUpstream, readAudit } from './dependencies.ts'
import { readLint } from './lint.ts'
import { readLeaks } from './secrets.ts'
import { findForeignPackages, findUnpinnedActions } from './sources.ts'
import { readTestReport } from './tests.ts'
import { readDiagnostics } from './types.ts'

const tool = (code: number, stdout: string, stderr = '') => ({ code, stdout, stderr })

describe('types', () => {
  it('reads diagnostics', () => {
    expect(readDiagnostics(tool(0, ''))).toEqual([])
    expect(readDiagnostics(tool(2, "inferOS/a.ts(3,7): error TS2322: Type 'string' is wrong.\n")))
      .toEqual(["inferOS/a.ts:3 TS2322: Type 'string' is wrong."])
  })
  it('has no verdict when the compiler cannot start', () => {
    expect(() => readDiagnostics(tool(1, 'error TS5058: The path does not exist.'))).toThrow('TS5058')
  })
})

describe('lint', () => {
  it('reads errors and leaves out warnings', () => {
    const output = 'inferOS/a.ts:1:7: Unused. [Error/no-unused-vars]\ninferOS/a.ts:2:1: Shadow. [Warning/no-shadow]\n'
    expect(readLint(tool(1, output))).toEqual(['inferOS/a.ts:1 Unused. [Error/no-unused-vars]'])
  })
  it('has no verdict when the linter breaks', () => {
    expect(() => readLint(tool(1, '', 'bad configuration'))).toThrow('bad configuration')
  })
})

describe('tests', () => {
  const report = (statuses: string[], fileStatus = 'passed', success = true) => JSON.stringify({
    success, numTotalTests: statuses.length,
    testResults: [{
      name: '/repo/libs/a.test.ts', status: fileStatus,
      assertionResults: statuses.map((status, index) => ({ fullName: `case ${index}`, status })),
    }],
  })
  it('names each failed test', () => {
    expect(readTestReport('/repo', report(['passed']))).toEqual([])
    expect(readTestReport('/repo', report(['passed', 'failed'], 'failed', false)))
      .toEqual(['libs/a.test.ts failed: case 1'])
    expect(readTestReport('/repo', report([], 'failed', false))).toEqual(['libs/a.test.ts failed outside its tests'])
  })
  it.each([
    ['a skipped test', report(['passed', 'skipped']), 'skipped'],
    ['no tests', report([]), 'no tests'],
    ['an error outside the tests', report(['passed'], 'passed', false), 'outside the tests'],
    ['an unreadable report', '{}', ''],
  ])('has no verdict with %s', (_name, text, message) => {
    expect(() => readTestReport('/repo', text)).toThrow(message)
  })
})

describe('dependencies', () => {
  const audit = (severity: string) => JSON.stringify({
    advisories: { 1: { github_advisory_id: 'GHSA-aaaa', module_name: 'pkg', severity, findings: [{ version: '1.0.0' }] } },
    metadata: { vulnerabilities: { [severity]: 1 } },
  })
  const line = 'pnpm-lock.yaml: pkg 1.0.0 has a high advisory, GHSA-aaaa'
  const found = readAudit(audit('high'))

  it('looks at high and critical advisories', () => {
    expect(readAudit(audit('moderate'))).toEqual([])
    expect(readAudit(audit('critical'))).toHaveLength(1)
  })
  it('blocks what the fork adds and reports what upstream already had', () => {
    expect(compareWithUpstream(found, [], '[]')).toEqual({ added: [line], inherited: [] })
    expect(compareWithUpstream(found, found, '[]')).toEqual({ added: [], inherited: [line] })
  })
  it('blocks another version of a package upstream has', () => {
    const older = found.map((each) => ({ ...each, version: '0.9.0' }))
    expect(compareWithUpstream(found, older, '[]').added).toEqual([line])
  })
  it('accepts a reviewed advisory for its own package only', () => {
    const accept = (name: string) => JSON.stringify([{ id: 'GHSA-aaaa', package: name, reason: 'not reachable' }])
    expect(compareWithUpstream(found, [], accept('pkg')).added).toEqual([])
    expect(compareWithUpstream(found, [], accept('other')).added).toHaveLength(1)
  })
  it('has no verdict when the registry did not answer', () => {
    expect(() => readAudit('{"error":{"code":"ENOTFOUND"}}')).toThrow()
    expect(() => readAudit('')).toThrow()
  })
})

describe('sources', () => {
  it('finds packages from elsewhere', () => {
    expect(findForeignPackages('resolution: {tarball: https://registry.npmjs.org/a/-/a.tgz}')).toEqual([])
    expect(findForeignPackages('x:\n  resolution: {tarball: https://example.com/a.tgz}')).toHaveLength(1)
    expect(findForeignPackages('resolution: {commit: abc, repo: https://example.com/a.git, type: git}')).toHaveLength(1)
  })
  it('wants a full commit for every action', () => {
    const sha = 'a'.repeat(40)
    expect(findUnpinnedActions('w.yml', `- uses: actions/a@${sha} # v1\n- uses: ./local\n`)).toEqual([])
    expect(findUnpinnedActions('w.yml', 'steps:\n  - uses: actions/a@v1\n')).toEqual([
      'w.yml:2 pins actions/a@v1 to something other than a full commit SHA',
    ])
  })
})

describe('secrets', () => {
  it('names the rule and place, never the secret', () => {
    const leak = {
      RuleID: 'some-key', File: 'libs/a.ts', StartLine: 4, Commit: '', Fingerprint: 'libs/a.ts:some-key:4',
      Secret: 'planted', Match: 'key = planted',
    }
    expect(readLeaks(JSON.stringify([leak]))).toEqual([
      'libs/a.ts:4 some-key: possible secret (fingerprint libs/a.ts:some-key:4)',
    ])
  })
  it('refuses a download that is not the pinned one', () => {
    expect(() => verifyArchive(new Uint8Array([1]), 'linux_x64')).toThrow('does not match')
    expect(() => verifyArchive(new Uint8Array([1]), 'plan9_mips')).toThrow('no pinned')
  })
})
