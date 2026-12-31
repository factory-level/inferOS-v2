#!/usr/bin/env node

// Shows the check passing on this repository, then catching one mistake at a time:
//   node inferOS/tooling/instructions/demo.ts
// Mistakes are made in memory, so no file changes. Exits 0 if all were caught, 1 if not, 2 if it
// could not run.

import { repositoryFiles, withEdits } from './repository.ts'
import { checkInstructions, ENTRY, GUIDE, guideCommands, type Finding } from './rules.ts'

interface Mistake {
  title: string
  edits: Record<string, string | null>
  rule: Finding['rule']
}

try {
  const files = repositoryFiles('.')
  const entry = files.read(ENTRY)
  const [command = ''] = guideCommands(files.read(GUIDE)).fork
  const mistakes: Mistake[] = [
    { title: 'copy a shared command into the entry file', rule: 'command-outside-guide',
      edits: { [ENTRY]: `${entry}\nRun \`${command}\`.\n` } },
    { title: 'list the checks again in another doc', rule: 'command-outside-guide',
      edits: { 'inferOS/docs/checks.md': `# Checks\n\n\`\`\`sh\n${command}\n\`\`\`\n` } },
    { title: 'give Claude Code its own copy of the rules', rule: 'claude-copy',
      edits: { 'inferOS/CLAUDE.md': entry } },
    { title: 'let the entry file grow into a handbook', rule: 'too-long',
      edits: { [ENTRY]: entry + 'One more rule.\n'.repeat(60) } },
    { title: 'delete the guide the entry file links to', rule: 'broken-link', edits: { [GUIDE]: null } },
    { title: 'drop the escalation steps', rule: 'missing-section',
      edits: { [ENTRY]: entry.replace('## When to stop', '## Notes') } },
    { title: 'lose our line in the root AGENTS.md during an upstream sync', rule: 'missing-pointer',
      edits: { 'AGENTS.md': files.read('AGENTS.md').replaceAll(ENTRY, 'inferOS/') } },
    { title: "hide upstream's guides behind a root CLAUDE.md", rule: 'hides-agents',
      edits: { 'CLAUDE.md': '@inferOS/AGENTS.md\n' } },
    { title: 'add a rule that only Claude Code would load', rule: 'bad-rule',
      edits: { '.claude/rules/extra.md': '# Always\n\n- Be careful.\n' } },
    { title: 'point a rule at files that do not exist', rule: 'unused-rule',
      edits: { '.claude/rules/extra.md': '---\npaths:\n  - "inferOS/**/*.nothing"\n---\n\n- Be careful.\n' } },
    { title: 'stop giving Codex the rules', rule: 'codex-misses-rules',
      edits: { '.codex/hooks.json': files.read('.codex/hooks.json').replaceAll('scoped-rules-hook.ts', 'gone.ts') } },
  ]

  const clean = checkInstructions(files)
  console.log(`${clean.length === 0 ? 'pass  ' : 'FAIL  '} this repository`)
  for (const { path, line, rule, message } of clean) console.log(`        ${path}:${line} ${rule}: ${message}`)

  const missed = mistakes.filter(({ title, edits, rule }) => {
    const caught = checkInstructions(withEdits(files, edits)).find((found) => found.rule === rule)
    console.log(`${caught ? 'caught' : 'MISSED'} ${title}`)
    if (caught) console.log(`        ${caught.path}:${caught.line} ${caught.rule}: ${caught.message}`)
    return caught === undefined
  })
  process.exitCode = clean.length === 0 && missed.length === 0 ? 0 : 1
} catch (error) {
  console.error('Demo: could not run.', error instanceof Error ? error.message : error)
  process.exitCode = 2
}
