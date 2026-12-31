import { CI_CASES } from './ci.ts'
import { LIVE_CASES } from './live.ts'
import { LAWS } from './matrix.ts'
import type { RunRecord } from './records.ts'

interface Required {
  key: string
  issue: string
  title: string
  command: string
}

const COMMAND = 'node inferOS/tooling/m0-proof/cli.ts'
const CLIENTS = ['claude', 'codex'] as const

/** Everything FAC-507 has to show. Whatever has no record is unverified. */
export const REQUIRED: readonly Required[] = [
  ...LAWS.flatMap(({ issue, cases }) => cases.map((item) => ({
    key: item.id, issue, title: item.title, command: `${COMMAND} --case ${item.id}`,
  }))),
  ...CLIENTS.flatMap((client) => LIVE_CASES.map(({ id, issue, title }) => ({
    key: `${id}:${client}`, issue, title: `${title} (${client})`, command: `${COMMAND} live ${client} ${id}`,
  }))),
  ...CI_CASES.map(({ id, issue, title }) => ({ key: id, issue, title, command: `${COMMAND} ci ${id}` })),
  ...CLIENTS.flatMap((client) => [
    { key: `deliver:${client}`, issue: 'FAC-507', title: `${client} delivers the draft save`, command: `${COMMAND} deliver ${client}` },
    { key: `verdict:${client}`, issue: 'FAC-507', title: `That delivery passes without ${client}`, command: `${COMMAND} verdict ${client}` },
  ]),
]

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll(/\s+/g, ' ')

/** The published results. The newest run of each case counts, and earlier runs that differ are listed. */
export function formatResults(records: readonly RunRecord[], required: readonly Required[] = REQUIRED): string {
  const rows = required.map((item) => {
    const runs = records.filter(({ key }) => key === item.key)
    const latest = runs.at(-1)
    return { ...item, latest, result: latest?.result ?? 'unverified', earlier: runs.slice(0, -1) }
  })
  const count = (wanted: RunRecord['result']) => rows.filter(({ result }) => result === wanted).length
  const complete = count('passed') === rows.length
  const lines = [
    '# M0 exit test: results',
    '',
    `Written by \`${COMMAND} report\`. Do not edit by hand.`,
    '',
    `**${complete ? 'Every case passed.' : 'Not complete, so M1 stays blocked.'}** `
      + `${count('passed')} passed, ${count('failed')} failed, ${count('unverified')} unverified.`,
    '',
    '| Issue | Case | Result |',
    '|---|---|---|',
    ...rows.map(({ issue, title, result }) => `| ${issue} | ${cell(title)} | ${result} |`),
    '',
    '## Runs',
  ]
  for (const { key, title, command, latest, earlier } of rows) {
    if (latest === undefined) continue
    lines.push(
      '', `### ${key}: ${title}`, '',
      `- Reproduce: \`${command}\``,
      `- Ran: \`${latest.command}\``,
      `- Commit: \`${latest.commit}\`, ${latest.at}`,
      `- Client: ${latest.client}`,
      `- Expected: ${latest.expected}`,
      `- Observed: ${latest.observed}`,
      ...(latest.corrected === undefined ? [] : [`- Corrected version: ${latest.corrected}`]),
      `- Time: ${latest.seconds.toFixed(1)} s, attempts: ${latest.attempts}, manual intervention: ${latest.intervention}`,
      ...(latest.evidence ? [`- Evidence: ${latest.evidence}`] : []),
      ...earlier.filter(({ result }) => result !== 'passed')
        .map(({ at, result, observed }) => `- Earlier run, ${at}: ${result}. ${observed}`),
    )
  }
  return `${lines.join('\n')}\n`
}
