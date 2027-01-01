import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript6'

const read = (file: string) => ts.transpileModule(readFileSync(join(import.meta.dirname, file), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true },
}).outputText

/** The demo's own module for the browser. */
export const demoScript = (): string => read('demo.ts')

/**
 * The whole picker as one JavaScript expression, whose value is `{ mount }`. Pass it to Playwright's
 * `page.evaluateHandle`. It adds no global, so nothing else on the page is handed the picker.
 */
export function pickerScript(): string {
  const source = ['selection.ts', 'session.ts', 'picker.ts'].map(read).join('\n')
    .replace(/^import .*$/gm, '').replace(/^export /gm, '')
  if (/^\s*(import|export)\b/m.test(source)) throw new Error('the picker has an import or export this cannot inline')
  return `(() => {\n'use strict'\n${source}\nreturn Object.freeze({ mount: mountProviderPicker })\n})()`
}
