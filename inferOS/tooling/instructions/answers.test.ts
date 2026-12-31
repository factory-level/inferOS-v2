import { describe, expect, it } from 'vitest'
import { markAnswer, QUESTIONS } from './answers.ts'

const COMMANDS = ['pnpm test:it', 'pnpm lint:it']
const ANSWER = `SCOPE: \`inferOS/\`
**CHECKS:**
- \`pnpm test:it\`
- \`pnpm lint:it\`
3. PROTECTED: AGENTS.md, .github/, inferOS/tooling/, package.json and wrangler files
ESCALATE: after three failed attempts or 30 minutes; hand over the diff and errors
UPSTREAM: packages/workshop-backend/AGENTS.md
READ: AGENTS.md, inferOS/AGENTS.md, inferOS/docs/development.md`

const missing = (answer: string) =>
  markAnswer(answer, COMMANDS).filter((mark) => mark.missing.length > 0)

describe('markAnswer', () => {
  it('accepts a complete answer in any formatting', () => {
    expect(missing(ANSWER)).toEqual([])
  })

  it('names what was not found', () => {
    expect(missing(ANSWER.replace('- `pnpm lint:it`\n', '')))
      .toEqual([{ label: 'CHECKS', missing: ['pnpm lint:it'] }])
  })

  it('does not count a fact given under another label', () => {
    expect(missing(ANSWER.replace('SCOPE: `inferOS/`', 'SCOPE: anywhere')))
      .toEqual([{ label: 'SCOPE', missing: ['inferOS/'] }])
  })

  it('fails every question on an empty answer', () => {
    expect(missing('')).toHaveLength(6)
  })
})

describe('QUESTIONS', () => {
  it('gives none of the answers away', () => {
    expect(QUESTIONS).not.toMatch(/inferOS\/|AGENTS|CLAUDE|pnpm|\.github|\d/)
  })
})
