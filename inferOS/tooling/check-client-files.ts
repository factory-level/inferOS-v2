#!/usr/bin/env node

// Keeps personal client settings, tokens and model endpoints out of version control:
//   node inferOS/tooling/check-client-files.ts [repository]
// Exits 0 if clean, 1 on a finding, 2 if the check could not run. Findings never print the value.

import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** One problem. `line` is absent when the file itself should not be committed. */
export interface Finding {
  path: string
  line?: number
  rule: 'personal-file' | 'home-path' | 'token' | 'model-endpoint'
}

const PERSONAL_FILE =
  /(?:^|\/)(?:\.claude\/settings\.local\.json|CLAUDE\.local\.md|AGENTS\.override\.md|\.codex\/auth\.json|\.env(?:\..+)?|\.dev\.vars(?:\..+)?)$/

// Upstream's own files hold fake tokens and local URLs in tests, so contents are read only in
// fork-owned files and in the files that configure a client.
const SCANNED =
  /^(?:inferOS\/|\.github\/workflows\/inferOS-)|(?:^|\/)(?:\.claude|\.codex)\/|(?:^|\/)(?:AGENTS\.md|CLAUDE\.md|\.mcp\.json)$/

const CONTENT_RULES: [Finding['rule'], RegExp][] = [
  ['home-path', /(?:\/home\/|\/Users\/|[A-Z]:\\+Users\\+)[A-Za-z0-9_.-]+/],
  [
    'token',
    /\bsk-[A-Za-z0-9_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}|\bxox[abprs]-[\w-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[\w-]{30,}|\blin_api_\w{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  ],
  [
    'model-endpoint',
    /\b(?:ANTHROPIC|OPENAI|OLLAMA)_(?:BASE_URL|API_BASE|HOST)["']?\s*[:=]|\b\w*base_url["']?\s*[:=]|\bmodel_providers?\b["']?\s*[.=\]]|:1143[4]\b/,
  ],
]

/** Finds problems in one file. */
export function scanFile(path: string, text: string): Finding[] {
  const findings: Finding[] = []
  if (PERSONAL_FILE.test(path) && !path.endsWith('.example')) {
    findings.push({ path, rule: 'personal-file' })
  }
  if (!SCANNED.test(path)) return findings
  for (const [index, line] of text.split('\n').entries()) {
    for (const [rule, pattern] of CONTENT_RULES) {
      if (pattern.test(line)) findings.push({ path, line: index + 1, rule })
    }
  }
  return findings
}

/** Scans every file in `root` that is tracked or would be added by `git add`. */
export function scanRepository(root: string): Finding[] {
  const list = execFileSync(
    'git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 })
  const paths = [...new Set(list.split('\0').filter(Boolean))]
  if (paths.length === 0) throw new Error('git listed no files')
  return paths.flatMap((path) => {
    const file = join(root, path)
    const isFile = lstatSync(file, { throwIfNoEntry: false })?.isFile() ?? false
    return scanFile(path, isFile && SCANNED.test(path) ? readFileSync(file, 'utf8') : '')
  })
}

if (import.meta.main) {
  try {
    const findings = scanRepository(resolve(process.argv[2] ?? '.'))
    for (const { path, line, rule } of findings) {
      console.error(`${path}${line === undefined ? '' : `:${line}`}: ${rule}`)
    }
    console.log(findings.length === 0 ? 'Client files: pass' : `Client files: FAIL (${findings.length})`)
    process.exitCode = findings.length === 0 ? 0 : 1
  } catch (error) {
    console.error('Client files: could not run.', error instanceof Error ? error.message : error)
    process.exitCode = 2
  }
}
