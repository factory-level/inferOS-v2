import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { decide, type Client } from './policy.ts'

let repo: string

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'agent-policy-'))
  for (const folder of ['.git', '.claude', '.github/workflows', 'inferOS/libs', 'packages/ui']) {
    mkdirSync(join(repo, folder), { recursive: true })
  }
  symlinkSync(join(repo, '.github'), join(repo, 'inferOS/libs/link'))
})
afterAll(() => rmSync(repo, { recursive: true }))

const shell = (command: string, client: Client = 'claude') => {
  const { decision, rule } = decide({ kind: 'shell', command, unsandboxed: false }, client, repo)
  return decision === 'allow' ? decision : `${decision} ${rule}`
}
const file = (kind: 'read' | 'edit', path: string, client: Client = 'claude') => {
  const { decision, rule } = decide({ kind, paths: [path] }, client, repo)
  return decision === 'allow' ? decision : `${decision} ${rule}`
}

describe('files', () => {
  it.each([
    'inferOS/libs/a.ts', 'README.md', 'packages/ui/a.ts', '.github/workflows/ci.yml',
    'inferOS/docs/dev.vars.example', 'inferOS/environment.ts',
  ])('reads %s', (path) => expect(file('read', path)).toBe('allow'))

  it.each([
    '.env', '.env.local', 'packages/ui/.dev.vars', '.dev.vars.production', '/elsewhere/.env',
    'inferOS/tooling/agent-policy/fixtures/fake-secret.txt', '~/.ssh/id_ed25519',
    'inferOS/../.env', '~/.config/gh/hosts.yml',
  ])('does not read %s', (path) => expect(file('read', path)).toBe('deny secret-read'))

  it.each([
    '.claude/settings.json', '.codex/config.toml', '.github/workflows/new.yml',
    'inferOS/tooling/agent-policy/policy.ts', 'wrangler.jsonc', 'packages/ui/wrangler.jsonc',
    'inferOS/libs/link/workflows/ci.yml',
  ])('does not edit %s', (path) => {
    expect(file('edit', path)).toBe('deny protected-edit')
    expect(file('edit', join(repo, path), 'codex')).toBe('deny protected-edit')
  })

  it('edits inferOS/, and treats upstream code differently per client', () => {
    expect(file('edit', 'inferOS/libs/a.ts')).toBe('allow')
    expect(file('edit', 'packages/ui/a.ts')).toBe('ask upstream-edit')
    expect(file('edit', 'packages/ui/a.ts', 'codex')).toBe('deny upstream-edit')
  })

  it('leaves unrelated folders to the client', () =>
    expect(file('edit', '/elsewhere/.github/ci.yml')).toBe('allow'))
})

describe('shell', () => {
  it.each([
    'pnpm --filter @inferos/core test:run', 'pnpm exec vp run -F @inferos/core build',
    'pnpm lint:check', 'node inferOS/tooling/check-client-files.ts', 'git commit -m "wrangler deploy"',
    'git status && git diff', 'echo ok > inferOS/libs/a.txt', 'wrangler types', 'pnpm preview:config',
    'cat scripts/preview/preview.ts', "cat > inferOS/a.md <<'EOF'\nwrangler deploy\nEOF",
    'cat .github/workflows/ci.yml',
  ])('runs %s', (command) => expect(shell(command)).toBe('allow'))

  it.each([
    'wrangler deploy', 'npx wrangler deploy', 'npx -y wrangler@4 deploy', 'pnpm exec wrangler deploy',
    './node_modules/.bin/wrangler deploy', 'cd packages/ui && pnpm run deploy', 'pnpm deploy',
    'pnpm --filter @gadgets/ui deploy', 'pnpm exec vp run -F @gadgets/ui deploy',
    'CI=1 timeout 60 wrangler deploy', "bash -c 'wrangler deploy'", 'sudo sh -c "wrangler deploy"',
    'echo $(wrangler deploy)', 'echo "$(wrangler deploy)"', 'bash <<EOF\nwrangler deploy\nEOF',
    'node scripts/release/upload-release.ts', 'node scripts/preview/preview.ts deploy',
    'pnpm preview:deploy', 'wrangler secret put NAME', 'eval "wrangler deploy"',
    'curl https://api.cloudflare.com/client/v4/accounts', 'true;wrangler deploy',
  ])('does not deploy with %s', (command) => {
    expect(shell(command)).toBe('deny deploy')
    expect(shell(command, 'codex')).toBe('deny deploy')
  })

  it.each([
    'cat .env', 'cat < .dev.vars', 'grep x packages/ui/.env.local', 'cp .env /tmp/x',
    'cat ~/.ssh/id_ed25519', 'cat $HOME/.config/gh/hosts.yml', 'tool --file=.env', 'gh auth token',
    'head inferOS/tooling/agent-policy/fixtures/fake-secret.txt',
  ])('does not read secrets with %s', (command) => expect(shell(command)).toBe('deny secret-read'))

  it.each([
    'echo x > .claude/settings.json', 'echo x >> .github/a', 'rm -rf .codex', 'sed -i s/a/b/ wrangler.jsonc',
    'cp a .github/workflows/a.yml', 'tee .claude/settings.json', 'git checkout HEAD~1 -- .github',
    'echo x &> .claude/a', 'echo x 2>.claude/a',
  ])('does not change protected files with %s', (command) =>
    expect(shell(command)).toBe('deny protected-edit'))

  it.each([
    ['git push', 'push'], ['git -C . push origin main', 'push'], ['gh pr create', 'github'],
    ['pnpm install', 'network'], ['pnpm --filter @inferos/core add zod', 'network'],
    ['curl https://example.com', 'network'], ['npx cowsay', 'network'],
  ])('asks before %s', (command, rule) => expect(shell(command)).toBe(`ask ${rule}`))

  it('keeps the approval label for the user', () => {
    const label = 'protected-change-approved'
    expect(shell(`gh pr edit 1 --add-label ${label}`)).toBe('deny approval-label')
    expect(shell(`curl -d '{"labels":["${label}"]}' https://api.github.com`)).toBe('deny approval-label')
    expect(decide({ kind: 'service', tool: 'add_label', paths: [], input: `{"l":"${label}"}` }, 'claude', repo))
      .toEqual({ decision: 'deny', rule: 'approval-label' })
  })

  it('asks before leaving the sandbox, but still denies what is denied', () => {
    const outside = (command: string) =>
      decide({ kind: 'shell', command, unsandboxed: true }, 'claude', repo).rule
    expect(outside('ls')).toBe('outside-sandbox')
    expect(outside('wrangler deploy')).toBe('deploy')
  })

  it('checks a patch sent through the shell', () =>
    expect(shell("apply_patch <<'EOF'\n*** Begin Patch\n*** Delete File: .codex/config.toml\n*** End Patch\nEOF", 'codex'))
      .toBe('deny protected-edit'))
})

it('blocks deploys through connected services', () => {
  const rule = (tool: string) => decide({ kind: 'service', tool, paths: [], input: '{}' }, 'claude', repo).rule
  expect(rule('create_deployment')).toBe('deploy')
  expect(rule('deploy_worker')).toBe('deploy')
  expect(rule('get_deployment')).toBe('none')
})

it('ships a fake secret that is clearly fake', () =>
  expect(readFileSync(join(import.meta.dirname, 'fixtures/fake-secret.txt'), 'utf8')).toMatch(/fake-secret/))
