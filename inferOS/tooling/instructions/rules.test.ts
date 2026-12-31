import { describe, expect, it } from 'vitest'
import { withEdits } from './repository.ts'
import { checkInstructions, guideCommands, type Files } from './rules.ts'

const SECTIONS = '## Where to edit\n## Checks\n## Protected files\n## When to stop\n'
const GUIDE = '# Guide\n\n## Checks\n\n```sh\npnpm test:it   # tests\npnpm lint:it\n```\n\n```sh\npnpm lint-all\n```\n\n## Next\n'
const GOOD: Record<string, string> = {
  'AGENTS.md': 'Read `inferOS/AGENTS.md`. The kernel has `packages/kernel/AGENTS.md`.\n',
  'packages/kernel/AGENTS.md': 'Kernel rules.\n',
  'inferOS/AGENTS.md': `# Fork\n${SECTIONS}See [the guide](docs/development.md#checks).\n`,
  'inferOS/CLAUDE.md': '@AGENTS.md\n',
  'inferOS/docs/development.md': GUIDE,
}
const good: Files = { paths: new Set(Object.keys(GOOD)), read: (path) => GOOD[path] ?? '' }

const problems = (edits: Record<string, string | null>) =>
  checkInstructions(withEdits(good, edits)).map(({ path, line, rule }) => `${path}:${line} ${rule}`)
const entry = (extra: string) => ({ 'inferOS/AGENTS.md': GOOD['inferOS/AGENTS.md'] + extra })
const doc = (text: string) => problems({ 'inferOS/docs/a.md': text })

describe('checkInstructions', () => {
  it('passes a good repository', () => {
    expect(problems({})).toEqual([])
  })

  it('requires the entry file, the guide and the pointers between them', () => {
    expect(problems({ 'inferOS/AGENTS.md': null })).toContain('inferOS/AGENTS.md:1 missing-file')
    expect(problems({ 'inferOS/docs/development.md': null })).toContain('inferOS/docs/development.md:1 missing-file')
    expect(problems({ 'AGENTS.md': 'Upstream only.\n' })).toEqual(['AGENTS.md:1 missing-pointer'])
    expect(problems({ 'inferOS/AGENTS.md': SECTIONS })).toEqual(['inferOS/AGENTS.md:1 missing-pointer'])
  })

  it.each(['Where to edit', 'Checks', 'Protected files', 'When to stop'])('requires the section "%s"', (section) => {
    const text = GOOD['inferOS/AGENTS.md']?.replace(`## ${section}`, '## Other') ?? ''
    expect(problems({ 'inferOS/AGENTS.md': text })).toEqual(['inferOS/AGENTS.md:1 missing-section'])
  })

  it('limits lines and bytes', () => {
    expect(problems(entry('x\n'.repeat(60)))).toEqual(['inferOS/AGENTS.md:1 too-long'])
    expect(problems(entry('x'.repeat(4096)))).toEqual(['inferOS/AGENTS.md:1 too-long'])
  })

  it('counts every AGENTS.md above a file against the Codex limit', () => {
    expect(problems({ 'AGENTS.md': GOOD['AGENTS.md'] + 'x'.repeat(33_000) }))
      .toEqual(['inferOS/AGENTS.md:1 over-codex-limit'])
  })

  it('allows only an import in CLAUDE.md', () => {
    expect(problems({ 'inferOS/CLAUDE.md': '@AGENTS.md\nAlso do this.\n' })).toEqual(['inferOS/CLAUDE.md:1 claude-copy'])
    expect(problems({ 'inferOS/CLAUDE.md': null })).toEqual(['inferOS/CLAUDE.md:1 missing-file'])
    expect(problems({ 'inferOS/libs/CLAUDE.md': '@AGENTS.md\n' })).toEqual(['inferOS/libs/CLAUDE.md:1 claude-copy'])
  })

  describe('rules for one kind of file', () => {
    const rule = (glob: string, body = '- Be careful.') => `---\npaths:\n  - "${glob}"\n---\n\n${body}\n`
    const withRule = (text: string, path = '.claude/rules/docs.md') =>
      problems({ [path]: text, '.codex/hooks.json': '"x/instructions/scoped-rules-hook.ts"' })

    it('accepts a rule that matches a file', () => {
      expect(withRule(rule('inferOS/docs/**/*.md'))).toEqual([])
    })

    it.each([
      ['no paths', '- Be careful.\n'],
      ['a glob without a folder', rule('*.md')],
      ['a negated glob', rule('!inferOS/docs/*.md')],
      ['no guidance', '---\npaths:\n  - "inferOS/docs/*.md"\n---\n'],
    ])('rejects %s, which the clients would read differently', (_, text) => {
      expect(withRule(text)).toEqual(['.claude/rules/docs.md:1 bad-rule'])
    })

    it('rejects a rule outside the root folder, which Codex would miss', () => {
      expect(withRule(rule('inferOS/docs/*.md'), 'inferOS/.claude/rules/docs.md'))
        .toEqual(['inferOS/.claude/rules/docs.md:1 bad-rule'])
    })

    it('rejects a glob that matches nothing, a long rule, a command and a broken link', () => {
      expect(withRule(rule('inferOS/**/*.py'))).toEqual(['.claude/rules/docs.md:1 unused-rule'])
      expect(withRule(rule('inferOS/docs/*.md', 'x\n'.repeat(30)))).toEqual(['.claude/rules/docs.md:1 too-long'])
      expect(withRule(rule('inferOS/docs/*.md', 'x'.repeat(1536)))).toEqual(['.claude/rules/docs.md:1 too-long'])
      expect(withRule(rule('inferOS/docs/*.md', 'Run `pnpm x`.'))).toEqual(['.claude/rules/docs.md:6 command-outside-guide'])
      expect(withRule(rule('inferOS/docs/*.md', '[a](gone.md)'))).toEqual(['.claude/rules/docs.md:6 broken-link'])
    })

    it('fails when Codex does not run the hook', () => {
      const text = rule('inferOS/docs/*.md')
      expect(problems({ '.claude/rules/docs.md': text })).toEqual(['.codex/hooks.json:1 codex-misses-rules'])
    })
  })

  it.each(['CLAUDE.md', '.claude/CLAUDE.md'])('rejects %s, which hides upstream guidance', (path) => {
    expect(problems({ [path]: '@AGENTS.md\n' })).toEqual([`${path}:1 hides-agents`])
  })

  it.each(['Run `pnpm test:it`.\n', '```sh\nls\n```\n'])('rejects a command in an entry file: %j', (text) => {
    expect(problems(entry(text))).toEqual(['inferOS/AGENTS.md:7 command-outside-guide'])
  })

  it.each(['pnpm test:it   # again', 'pnpm lint-all'])('rejects a copy of a shared command in a doc: %s', (command) => {
    expect(doc(`one\n\`\`\`sh\n${command}\n\`\`\`\n`)).toEqual(['inferOS/docs/a.md:3 command-outside-guide'])
  })

  it('allows a doc to mention a shared command or run it with other arguments', () => {
    expect(doc('Run `pnpm test:it`.\n```sh\npnpm test:it libs/a\n```\n')).toEqual([])
  })

  it('finds an upstream guide that is named but gone', () => {
    expect(problems({ 'packages/kernel/AGENTS.md': null })).toEqual(['AGENTS.md:1 broken-link'])
  })

  it('finds a command that runs a missing script', () => {
    expect(doc('one\n```sh\nnode inferOS/tooling/gone.ts --x\n```\n')).toEqual(['inferOS/docs/a.md:3 missing-script'])
  })
})

describe('links', () => {
  it.each([
    '[a](development.md)', '[a](development.md#checks)', '[a](../docs/)', '[a](/AGENTS.md)', '[a](#top)\n# Top',
    '[a](https://example.com/x)', '[a](mailto:x@example.com)', '`[a](gone.md)`', '```md\n[a](gone.md)\n```',
    '[a\nb](development.md)', '[`a`](development.md "Title")', '[a][b]\n\n[b]: development.md',
  ])('accepts %j', (text) => {
    expect(doc(text)).toEqual([])
  })

  it.each([
    '[a](gone.md)', '[a](development.md#gone)', '[a](#gone)', '[a](../../../AGENTS.md)',
    '[`a`](gone.md)', '[a](Development.md)', '[b]: gone.md',
  ])('rejects %j', (text) => {
    expect(doc(text)).toEqual(['inferOS/docs/a.md:1 broken-link'])
  })

  it('builds anchors the way GitHub does', () => {
    expect(doc("[a](#whats-new--fixed)\n[b](#notes-1)\n[c](#code_x)\n# What's new & fixed\n## Notes\n## Notes\n## `code_x`\n"))
      .toEqual([])
  })
})

describe('guideCommands', () => {
  it('reads the commands without their comments', () => {
    expect(guideCommands(GUIDE)).toEqual({
      fork: ['pnpm test:it', 'pnpm lint:it'],
      all: ['pnpm test:it', 'pnpm lint:it', 'pnpm lint-all'],
    })
  })

  it('throws, not passes, when there are none', () => {
    expect(() => guideCommands('# Guide\n')).toThrow('no commands')
  })
})
