#!/usr/bin/env node

// Gives Codex the `.claude/rules/` that match the files it just read or edited:
//   node inferOS/tooling/instructions/scoped-rules-hook.ts   (PostToolUse event as JSON on stdin)
// This is guidance, not a check, so a failure warns the person and never blocks the agent.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isObject, parseObject, textOf } from '../agent-policy/json.ts'
import { guidanceFor, touchedFiles } from './scoped-rules.ts'

try {
  const call = parseObject(readFileSync(0, 'utf8'))
  const input = isObject(call['tool_input']) ? call['tool_input'] : {}
  const root = resolve(import.meta.dirname, '../../..')
  const cwd = textOf(call['cwd']) || root
  const files = touchedFiles(root, cwd, textOf(call['tool_name']), textOf(input['command']))
  const additionalContext = guidanceFor(root, files)
  if (additionalContext !== '') {
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }))
  }
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error)
  console.log(JSON.stringify({ systemMessage: `The rules in .claude/rules/ were not loaded: ${reason}` }))
}
