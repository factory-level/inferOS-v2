// The published record of a run. It holds no source code, no raw output and nothing about the machine.

import { overallStatus, type StageResult, type Status } from './pipeline.ts'
import type { StageSet } from './stages.ts'

export interface Report {
  command: string
  set: StageSet
  status: Status
  commit: string
  base: string
  /** True when the checkout had uncommitted work, so the commit alone does not reproduce the run. */
  uncommittedChanges: boolean
  milliseconds: number
  stages: StageResult[]
}

const LABEL: Record<Status, string> = { passed: 'pass', failed: 'FAIL', incomplete: 'NOT RUN' }

const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(1)} s`

export function buildReport(details: Omit<Report, 'status' | 'command'>): Report {
  return {
    command: `node inferOS/tooling/verify/cli.ts ${details.set} --base ${details.base}`,
    status: overallStatus(details.stages),
    ...details,
  }
}

/** One stage for a terminal, followed by its findings. */
export function formatStage(stage: StageResult): string {
  const lines = [`${LABEL[stage.status].padEnd(8)}${stage.id.padEnd(17)}${seconds(stage.milliseconds).padStart(8)}  ${stage.rule}`]
  for (const line of [...stage.findings, ...stage.notes]) lines.push(`          ${line}`)
  if (stage.omittedFindings > 0) lines.push(`          and ${stage.omittedFindings} more lines`)
  return lines.join('\n')
}

/** The closing line for a terminal. */
export function formatVerdict({ status, stages, milliseconds }: Report): string {
  const count = (wanted: Status) => stages.filter((stage) => stage.status === wanted).length
  return `inferOS checks: ${LABEL[status]}. ${count('passed')} passed, ${count('failed')} failed,`
    + ` ${count('incomplete')} did not run, in ${seconds(milliseconds)}.`
}

// A finding is quoted as code. Backticks and line breaks in it could end the quote early.
const quote = (text: string) => `\`${text.replaceAll('`', "'").replaceAll(/\s+/g, ' ').trim()}\``

/** The summary shown on the CI run. */
export function formatMarkdown(report: Report): string {
  const lines = [
    `## ${formatVerdict(report)}`,
    '',
    `Commit \`${report.commit}\`${report.uncommittedChanges ? ', with uncommitted changes' : ''}. Reproduce it with:`,
    '',
    '```sh',
    report.command,
    '```',
    '',
    '| Stage | Result | Time | Rule |',
    '| -- | -- | -- | -- |',
    ...report.stages.map((stage) =>
      `| ${stage.id} | ${LABEL[stage.status]} | ${seconds(stage.milliseconds)} | ${stage.rule} |`),
  ]
  for (const stage of report.stages.filter(({ findings, notes }) => findings.length + notes.length > 0)) {
    lines.push('', `**${stage.id}**`, '', ...[...stage.findings, ...stage.notes].map((finding) => `- ${quote(finding)}`))
    if (stage.omittedFindings > 0) lines.push(`- and ${stage.omittedFindings} more lines`)
  }
  return `${lines.join('\n')}\n`
}
