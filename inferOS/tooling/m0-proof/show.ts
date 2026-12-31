// What a person sees. Lines from a tool are never reworded: long ones are cut, and marked with "…".

import type { Law } from './matrix.ts'
import type { RunRecord } from './records.ts'

const WIDTH = 100
const MAX_EVIDENCE = 4

export const lawName = ({ rule }: Law): string => rule.replace(/^inferOS-workflow-\d+-/, '').replaceAll('-', ' ')

/** Breaks a command between arguments, so that it can still be copied and run. */
export function wrapCommand(command: readonly string[]): string[] {
  const lines = ['  $']
  for (const part of command) {
    const line = lines.at(-1) ?? ''
    if (line.length + part.length + 3 > WIDTH) {
      lines[lines.length - 1] = `${line} \\`
      lines.push(`      ${part}`)
    } else lines[lines.length - 1] = `${line} ${part}`
  }
  return lines
}

/** Shortens a line to the width, keeping `wanted` in view. */
export function cut(line: string, wanted: string): string {
  const room = WIDTH - 4
  if (line.length <= room) return line
  const end = line.indexOf(wanted) + wanted.length
  // Keeps the start of the line, unless that would hide the text we looked for.
  return end < room ? `${line.slice(0, room - 1)}…` : `…${line.slice(Math.max(0, end - room + 2), end)}${end < line.length ? '…' : ''}`
}

/** The lines of `output` that hold the expected texts, or its end when none does. */
export function evidence(output: string, shows: readonly string[]): string[] {
  const lines = output.split('\n').map((line) => line.trim()).filter(Boolean)
  const found = new Map<string, string>()
  for (const text of shows) {
    const line = lines.find((candidate) => candidate.includes(text))
    if (line !== undefined && !found.has(line)) found.set(line, cut(line, text))
  }
  const chosen = found.size > 0 ? [...found.values()] : lines.map((line) => cut(line, ''))
  return (found.size > 0 ? chosen.slice(0, MAX_EVIDENCE) : chosen.slice(-MAX_EVIDENCE)).map((line) => `    ${line}`)
}

export interface Shown {
  title: string
  result: RunRecord['result']
  observed: string
}

/** The verdict on one law. `elsewhere` is what needs a live client or GitHub, from recorded runs. */
export function conclude(law: Law, here: readonly Shown[], elsewhere: readonly Shown[]): { proven: boolean; lines: string[] } {
  const open = [...here, ...elsewhere].filter(({ result }) => result !== 'passed')
  const reasons = open.map(({ title, result, observed }) => {
    const line = `  ${result}: ${title}: ${observed}`
    return line.length > WIDTH ? `${line.slice(0, WIDTH - 1)}…` : line
  })
  const recorded = elsewhere.filter(({ result }) => result === 'passed').map(({ title, observed }) => `  recorded: ${title} (${observed})`)
  return {
    proven: open.length === 0,
    lines: ['', ...recorded, ...reasons, `${open.length === 0 ? 'PROVEN' : 'NOT PROVEN'}  law ${law.number}: ${lawName(law)}`],
  }
}
