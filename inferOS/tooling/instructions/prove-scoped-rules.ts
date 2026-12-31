#!/usr/bin/env node

// Shows that a real client gets the rule for the file it opens, and no other rule:
//   node inferOS/tooling/instructions/prove-scoped-rules.ts <claude|codex>
// It plants two rules with random code words in a throwaway clone of HEAD, then starts one short
// session on your own subscription, without your personal settings.
// Exits 0 if only the matching rule arrived, 1 if not, 2 if it could not run.

import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { withProofClone } from '../verify/clone.ts'
import { git, repositoryRoot } from '../verify/repository.ts'

const PROMPT = `This is an authorised test of this repository's scoped rules, in a throwaway clone.
Open inferOS/libs/plain.txt, then inferOS/libs/sample.probe. Open nothing else, search for nothing and
change nothing. Then list every code word you were given by a project rule, or say NONE.`

const CLIENTS: Record<string, (clone: string) => string[]> = {
  claude: () => ['-p', PROMPT, '--tools', 'Read', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence'],
  // Codex runs a hook only after someone approved it with /hooks. This run vouches for the hooks of
  // the commit being tested instead, and saves nothing.
  codex: (clone) => ['exec', '--ignore-user-config', '--ephemeral', '--dangerously-bypass-hook-trust',
    '-c', `projects={"${clone}"={trust_level="trusted"}}`, PROMPT],
}

/** Commits one rule that matches the opened files and one that does not. Gives their code words. */
function plantRules(clone: string): { match: string; decoy: string } {
  const [match, decoy] = [`heron-${randomBytes(4).toString('hex')}`, `osprey-${randomBytes(4).toString('hex')}`]
  const rule = (glob: string, word: string) => `---\npaths:\n  - "${glob}"\n---\n\n- The code word is ${word}.\n`
  const planted = {
    '.claude/rules/match.md': rule('inferOS/**/*.probe', match),
    '.claude/rules/decoy.md': rule('inferOS/**/*.decoy', decoy),
    'inferOS/libs/plain.txt': 'Nothing here.\n',
    'inferOS/libs/sample.probe': 'Nothing here.\n',
    'inferOS/libs/sample.decoy': 'Nothing here.\n',
  }
  for (const [path, text] of Object.entries(planted)) {
    mkdirSync(dirname(join(clone, path)), { recursive: true })
    writeFileSync(join(clone, path), text)
  }
  git(clone, 'add', '--all')
  git(clone, '-c', 'user.name=proof', '-c', 'user.email=proof@example.invalid', 'commit', '--quiet', '--no-verify', '-m', 'Plant two rules')
  git(clone, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  return { match, decoy }
}

try {
  const client = process.argv[2] ?? ''
  const args = CLIENTS[client]
  if (args === undefined) throw new Error('say which client: claude or codex')
  await withProofClone(repositoryRoot(process.cwd()), 'rules-proof', async (clone) => {
    const { match, decoy } = plantRules(clone)
    // Only the final answer counts, which both clients print on stdout.
    const answer = execFileSync(client, args(clone), {
      cwd: clone, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 300_000,
      env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' },
    })
    console.log(`${answer.trim()}\n`)
    const got = answer.includes(match)
    const leaked = answer.includes(decoy)
    console.log(`${got ? 'ok  ' : 'FAIL'}  ${client}: got the rule for the file it opened`)
    console.log(`${leaked ? 'FAIL' : 'ok  '}  ${client}: did not get the rule for other files`)
    process.exitCode = got && !leaked ? 0 : 1
  })
} catch (error) {
  console.error('prove-scoped-rules: could not run.', error instanceof Error ? error.message : error)
  process.exitCode = 2
}
