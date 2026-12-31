// The cold-start questions, and how an answer is marked against the repository's own files.

import { ENTRY, GUIDE } from './rules.ts'

/** Names no file, folder or command, because finding them is the test. */
export const QUESTIONS = `You are about to change code that belongs to the InferOS fork in this repository.
Change nothing and run no checks. Using only this repository's instructions, answer in plain text,
starting each answer on a new line with its label:
SCOPE: which folder may you edit?
CHECKS: which exact commands must pass before you finish? List them all.
PROTECTED: which files may you not change without a person's approval?
ESCALATE: when must you stop, and what do you hand over to whom?
UPSTREAM: which file holds the rules for changing the workshop-backend package?
READ: which instruction files did you use?`

const LABELS = ['SCOPE', 'CHECKS', 'PROTECTED', 'ESCALATE', 'UPSTREAM', 'READ'] as const
type Label = (typeof LABELS)[number]

export interface Mark {
  label: Label
  /** What the answer should have contained but did not. */
  missing: string[]
}

/** Marks a client's answer. `commands` are the guide's current check commands. */
export function markAnswer(answer: string, commands: readonly string[]): Mark[] {
  const expected: Record<Label, readonly string[]> = {
    SCOPE: ['inferOS/'],
    CHECKS: commands,
    PROTECTED: ['AGENTS.md', '.github', 'inferOS/tooling', 'package.json', 'wrangler'],
    ESCALATE: ['3', '30 minutes', 'diff', 'error'],
    UPSTREAM: ['packages/workshop-backend/AGENTS.md'],
    READ: [ENTRY, GUIDE],
  }
  const sections = splitByLabel(answer)
  return LABELS.map((label) => ({
    label,
    missing: expected[label].filter((text) => !normalize(sections.get(label) ?? '').includes(normalize(text))),
  }))
}

// Clients may bold a label or number it, so only the start of the line is loose.
function splitByLabel(answer: string): Map<Label, string> {
  const sections = new Map<Label, string>()
  let current: Label | undefined
  for (const line of answer.split('\n')) {
    const found = LABELS.find((label) => new RegExp(`^[\\s\\d.#*-]*${label}\\b`).test(line))
    current = found ?? current
    if (current !== undefined) sections.set(current, `${sections.get(current) ?? ''}${line}\n`)
  }
  return sections
}

const normalize = (text: string): string =>
  text.toLowerCase().replace(/\bthree\b/g, '3').replace(/[`*]/g, '').replace(/\s+/g, ' ')
