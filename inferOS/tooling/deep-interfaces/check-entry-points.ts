// node inferOS/tooling/deep-interfaces/check-entry-points.ts [root]
// Outside code may use a domain only through its public files:
//   index.ts     anyone
//   adapter.ts   infra/
//   contract.ts  tests
// Exits 0 when clean, 1 on a violation, 2 when it could not run.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const LAYERS = ['apps', 'infra', 'domains', 'libs']
const RULE = 'inferOS-workflow-05-deep-interfaces'
/** `from '…'`, `import '…'`, `import('…')` and `require('…')`. */
const IMPORT = /\b(?:from|import|require)\s*\(?\s*(['"`])([^'"`\n]+)\1/g

export interface Violation {
  file: string
  line: number
  imported: string
}

export function checkEntryPoints(root: string): { scanned: number; violations: Violation[] } {
  const files = LAYERS.flatMap((layer) =>
    readdirSync(join(root, layer), { recursive: true, encoding: 'utf8' })
      .filter((path) => /\.[cm]?[jt]sx?$/.test(path) && !path.split(sep).includes('node_modules'))
      .map((path) => join(layer, path).split(sep).join('/')),
  )
  const violations = files.flatMap((file) => {
    const source = readFileSync(join(root, file), 'utf8')
    return [...source.matchAll(IMPORT)].flatMap((match) => {
      const specifier = match[2]
      const imported = specifier.startsWith('.')
        ? relative(root, resolve(root, dirname(file), specifier)).split(sep).join('/')
        : specifier
      if (isAllowed(file, imported)) return []
      return [{ file, line: source.slice(0, match.index).split('\n').length, imported }]
    })
  })
  return { scanned: files.length, violations }
}

function isAllowed(file: string, imported: string): boolean {
  const target = /(?:^|\/)domains\/([^/]+)(?:\/(.+))?$/.exec(imported)
  if (!target) return true
  const [, domain, inside = 'index'] = target
  if (file.startsWith(`domains/${domain}/`)) return true
  const entry = inside.replace(/\.[cm]?[jt]s$/, '')
  if (entry === 'index') return true
  if (entry === 'adapter') return file.startsWith('infra/')
  return entry === 'contract' && /\.test\.[jt]sx?$/.test(file)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const root = resolve(process.argv[2] ?? join(import.meta.dirname, '../..'))
    const { scanned, violations } = checkEntryPoints(root)
    if (scanned === 0) throw new Error(`no source files found under ${root}`)
    for (const { file, line, imported } of violations) {
      console.error(`${file}:${line} imports ${imported}, which is private to its domain. [${RULE}]`)
    }
    console.log(`${RULE}: ${scanned} files checked, ${violations.length} violations`)
    process.exitCode = violations.length > 0 ? 1 : 0
  } catch (error) {
    console.error(`${RULE}: could not run:`, error)
    process.exitCode = 2
  }
}
