/** The small module that the demo edits. It exists only inside the throwaway clone. */
export const SAMPLE = 'inferOS/apps/edit-demo-sample'

type Files = Record<string, string>

/** One file. `limit` is source text, so that a wrong type can be planted. */
export const titleFile = (title: string, limit = '60', field = 'title'): Files => ({
  [`${SAMPLE}/title.ts`]: `export interface Heading { ${field}: string; limit: number }

export const planned: Heading = { ${field}: '${title}', limit: ${limit} }
`,
})

/** All four files. Another `field` name makes the edit a rename across the module. */
export const sampleFiles = (title: string, field = 'title'): Files => ({
  ...titleFile(title, '60', field),
  [`${SAMPLE}/display.ts`]: `import type { Heading } from './title.ts'

export function headingLine(plan: Heading, position: number): string {
  const number = String(position).padStart(3, '0')
  return number + ' | ' + plan.${field}.toUpperCase()
}
`,
  [`${SAMPLE}/edit.ts`]: `import type { Heading } from './title.ts'

export const reworded = (plan: Heading, ${field}: string): Heading => ({ ...plan, ${field} })
`,
  [`${SAMPLE}/export.ts`]: `import { headingLine } from './display.ts'
import { planned } from './title.ts'

export const exported = [headingLine(planned, 1), planned.${field}].join(',')
`,
})

/** Valid code that is expensive to type-check, so the real compiler gets slower and no check is altered. */
export const slowFile: Files = {
  [`${SAMPLE}/labels.ts`]: `type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9'
type Code = \`\${Digit}\${Digit}\${Digit}\`
type Row<Key extends string> = { [Other in Code]: \`\${Key}\${Other}\` }
type Table = { [Key in Code]: Row<Key>[Code] extends \`\${Key}\${infer Rest}\` ? Rest : never }

export const lastLabel: Table[Code] = '999'
`,
}
