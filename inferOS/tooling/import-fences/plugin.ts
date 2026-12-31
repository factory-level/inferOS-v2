// The import rules as a lint rule, for feedback in editors and `pnpm lint:check`. A lint-disable
// comment can silence it, so cli.ts, which ignores such comments, is the check that decides.
import { relative, resolve, sep } from 'node:path'
import type { Plugin, Rule } from 'vite-plus/lint/plugins'
import { checkSource, isExcepted } from './check.ts'
import { EXCEPTIONS } from './exceptions.ts'
import type { Workspace } from './fences.ts'
import { loadWorkspace } from './workspace.ts'

const ROOT = resolve(import.meta.dirname, '../../..')
let workspace: Workspace | undefined

const importFences: Rule = {
  meta: {
    type: 'problem',
    docs: { description: 'Keep imports inside the inferOS layers' },
    messages: { broken: '{{rule}}: {{message}}' },
    schema: [],
  },
  create(context) {
    const file = relative(ROOT, context.filename).split(sep).join('/')
    return {
      Program() {
        workspace ??= loadWorkspace(ROOT)
        for (const finding of checkSource(file, context.sourceCode.text, workspace)) {
          if (isExcepted(finding, EXCEPTIONS)) continue
          const { line, rule, message } = finding
          const start = { line, column: 0 }
          context.report({ loc: { start, end: start }, messageId: 'broken', data: { rule, message } })
        }
      },
    }
  },
}

export default { meta: { name: 'inferos' }, rules: { 'import-fences': importFences } } satisfies Plugin
