import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spend, type Usage } from '../../domains/agent-budget/index.ts'
import type { Ledger, StopReason, TaskRecord } from './ledger.ts'
import { redact } from './redact.ts'
import { saveChange } from './worktree.ts'

const MAX_SUMMARY_LINES = 60
const MAX_ERROR_CHARACTERS = 8_000
const MAX_MESSAGE_CHARACTERS = 2_000
const MAX_ATTEMPTS_LISTED = 20

const REASONS: Record<StopReason, string> = {
  cancelled: 'Someone cancelled it.',
  attempts: 'It used all its attempts.',
  time: 'It used all its time.',
  cost: 'It reached its cost limit.',
  tokens: 'It reached its token limit.',
  'same-failure': 'The same failure came back, so another try was unlikely to help.',
  'check-unavailable': 'The check could not run, so there was no verdict to act on.',
}

const DECISIONS: Record<StopReason, string> = {
  cancelled: 'Drop the change, finish it by hand, or extend the task to let the client go on.',
  attempts: 'Read the last errors. Fix it by hand, narrow the task, or extend it if the attempts were getting closer.',
  time: 'Find out what was slow. Split the task, or extend it if it was still making progress.',
  cost: 'Decide whether the result so far is worth more spending. If not, finish it by hand.',
  tokens: 'Decide whether the result so far is worth more tokens. If not, finish it by hand.',
  'same-failure': 'Read the failure yourself: the task, the check or the approach may be wrong. Extend only after changing one of them.',
  'check-unavailable': 'Repair the check, then run the same command again. The remaining budget still applies.',
}

/** Writes the handoff and the patch beside the task record and returns the handoff's path. */
export function writeHandoff(ledger: Ledger, task: TaskRecord, reason: StopReason): string {
  const file = join(ledger.directory, 'handoff.md')
  writeFileSync(file, redact(render(task, reason, describeDiff(ledger, task))), { mode: 0o600 })
  return file
}

function render(task: TaskRecord, reason: StopReason, diff: string): string {
  const { attempts, limits, lastCheck } = task
  const omitted = Math.max(0, attempts.length - MAX_ATTEMPTS_LISTED)
  const lastMessage = attempts.at(-1)?.lastMessage
  return `# Handoff: ${task.task}

**Why it stopped:** ${REASONS[reason]} (\`${reason}\`)
**Next decision:** ${DECISIONS[reason]}

- Attempts: ${attempts.length} of ${limits.attempts}
- Time: ${minutes(task.activeMs)} of ${minutes(limits.activeMs)} minutes
- Tokens: ${describeSpend(task, 'tokens')}
- Cost in USD, as estimated by the client: ${describeSpend(task, 'costUsd')}
- Base commit: ${task.base}
- Check: \`${task.check.join(' ')}\`

## Attempts

${omitted > 0 ? `${omitted} earlier attempts not shown.\n` : ''}${attempts.slice(omitted).map((attempt, index) =>
  `${omitted + index + 1}. ${attempt.client} ${attempt.clientVersion}: ${attempt.ending ?? 'interrupted'}`).join('\n') || 'None.'}

## Last errors

${lastCheck
    ? `From the check after attempt ${lastCheck.afterAttempt}${lastCheck.afterAttempt < attempts.length ? ', the last one that finished' : ''}. Exit code ${lastCheck.code ?? 'unknown'}.\n\n${block(tail(lastCheck.output.trimEnd(), MAX_ERROR_CHARACTERS))}`
    : 'No check finished.'}

## Last change

${diff}
${lastMessage ? `\n## Last message from the client\n\n${block(tail(lastMessage, MAX_MESSAGE_CHARACTERS))}\n` : ''}
## Continue

Only a person should add budget:

\`\`\`sh
node inferOS/tooling/agent-task/cli.ts extend --task ${task.task} --attempts 1 --reason 'why another try will help'
\`\`\`
`
}

function describeDiff(ledger: Ledger, task: TaskRecord): string {
  try {
    const patch = join(ledger.directory, 'last.patch')
    const { summary, patchSaved, includesOtherWork } = saveChange(ledger.gitDirectory, task.task, patch)
    if (summary === '') return 'No files changed.'
    const lines = summary.split('\n')
    const shown = lines.length > MAX_SUMMARY_LINES ? [`${lines.length - MAX_SUMMARY_LINES} lines not shown`, ...lines.slice(-MAX_SUMMARY_LINES)] : lines
    const where = patchSaved
      ? `Full patch, not redacted: \`${patch}\``
      : 'The patch was too large to save. The change is still in the worktree.'
    const note = includesOtherWork ? 'The task merged or rebased, so this also shows work from elsewhere.\n' : ''
    return `${block(shown.join('\n'))}\n\n${note}${where}\nWorktree: \`${task.worktree}\``
  } catch {
    // The errors and counts are still worth handing over, for example when the task was discarded.
    return `Could not read the change. Look in the worktree: \`${task.worktree}\``
  }
}

export function describeSpend(task: TaskRecord, measure: keyof Usage): string {
  const limit = task.limits[measure]
  const { known, unknownAttempts } = spend(task.attempts, measure)
  const total = task.attempts.length > 0 && unknownAttempts === task.attempts.length
    ? 'unknown'
    : `${Number(known.toFixed(4))}${unknownAttempts > 0 ? ` known, ${unknownAttempts} attempts unknown` : ''}`
  if (limit === undefined) return `${total}, no limit set`
  return `${total}, limit ${limit}${unknownAttempts > 0 ? ' (only known use counts; attempts and time still apply)' : ''}`
}

/** A fence longer than any in the text, so the text cannot end the block. */
function block(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([run]) => run.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}text\n${text}\n${fence}`
}

export function tail(text: string, limit: number): string {
  return text.length <= limit ? text : `[start not shown]\n${text.slice(-limit)}`
}

function minutes(ms: number): string {
  return String(Number((ms / 60_000).toFixed(2)))
}
