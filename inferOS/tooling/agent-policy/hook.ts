#!/usr/bin/env node

// Checks a tool call before Claude Code or Codex runs it, and logs the decision:
//   node inferOS/tooling/agent-policy/hook.ts <claude|codex>   (hook event as JSON on stdin)
// Any failure denies the call. The log never holds commands, paths or contents.

import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { proposedEdits } from './edits.ts'
import { decide, REASONS, type Action, type Client, type Verdict } from './policy.ts'

type Input = Record<string, unknown>

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const PATH_KEYS = ['file_path', 'notebook_path', 'path', 'paths', 'uri']

/** Reduces a hook event to the action it asks for. */
export function toAction(tool: string, input: Input): Action {
  const paths = PATH_KEYS.flatMap((key) => input[key]).filter((path) => typeof path === 'string')
    .map((path) => path.replace(/^file:\/\//, ''))
  const edits = proposedEdits(tool, input)
  if (edits.length > 0) return { kind: 'edit', paths: edits.map(({ path }) => path) }
  if (/^(?:Bash|Monitor)$/.test(tool)) {
    return {
      kind: 'shell',
      command: text(input['command']),
      unsandboxed: input['dangerouslyDisableSandbox'] === true,
    }
  }
  if (tool.startsWith('mcp__')) {
    return { kind: 'service', tool: tool.split('__').at(-1)!, paths, input: JSON.stringify(input) }
  }
  return { kind: 'read', paths }
}

/** What the client expects on stdout. Nothing means the client's own rules decide. */
export function toOutput(event: string, client: Client, { decision, rule }: Verdict): string {
  // Codex rejects "ask" from a hook. Its command rules and sandbox do the asking.
  if (decision === 'allow' || (decision === 'ask' && client === 'codex')) return ''
  const reason = `[${rule}] ${REASONS[rule] ?? 'The policy check failed, so the call is blocked.'}`
  return JSON.stringify({
    hookSpecificOutput: event === 'PermissionRequest'
      ? { hookEventName: event, decision: { behavior: 'deny', message: reason } }
      : { hookEventName: event, permissionDecision: decision, permissionDecisionReason: reason },
  })
}

/** One log line. Takes only values from fixed sets, so nothing sensitive can get in. */
export function toLogLine(
  time: Date, client: Client, event: string, mode: string, { decision, rule }: Verdict,
): string {
  const known = (value: string, set: string[]) => (set.includes(value) ? value : 'other')
  return `${JSON.stringify({
    time: time.toISOString(),
    client,
    event: known(event, ['PreToolUse', 'PermissionRequest']),
    mode: known(mode, ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions']),
    decision,
    rule,
  })}\n`
}

if (import.meta.main) {
  const client: Client = process.argv[2] === 'codex' ? 'codex' : 'claude'
  const log = process.env['INFEROS_POLICY_LOG'] ?? join(import.meta.dirname, 'log', 'decisions.jsonl')
  let event = 'PreToolUse'
  let mode = ''
  let verdict: Verdict
  try {
    const call = JSON.parse(readFileSync(0, 'utf8')) as Input
    event = text(call['hook_event_name']) || event
    mode = text(call['permission_mode'])
    const input = (call['tool_input'] ?? {}) as Input
    verdict = decide(toAction(text(call['tool_name']), input), client, text(call['cwd']) || process.cwd())
  } catch {
    // The error could quote the command, so it is not printed.
    verdict = { decision: 'deny', rule: 'check-failed' }
  }
  try {
    appendFileSync(log, toLogLine(new Date(), client, event, mode, verdict))
  } catch {
    verdict = { decision: 'deny', rule: 'log-failed' }
  }
  process.stdout.write(toOutput(event, client, verdict))
}
