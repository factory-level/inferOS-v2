import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { findExport, lineOf, pathOf, Project, requireReplacement, type Finding } from './project.ts'
import type { MigrationRecord } from './record.ts'
import { findReferences, type Edit, type Target } from './references.ts'
import { inspectFiles } from './retired-uses.ts'

export interface Change {
  file: string
  before: string
  after: string
  /** The lines of `before` that change. */
  lines: number[]
}

export interface Plan {
  changes: Change[]
  /** Files to delete: the old API and its stale examples. */
  removals: { file: string; before: string }[]
  /** While there is one, nothing is written. */
  blockers: Finding[]
  /** For a person to judge. They do not stop the migration. */
  notes: Finding[]
}

/**
 * Plan every record against the same original tree. Combining edits by file lets two migrations
 * share a caller without one writing over the other. Validate the combined result before any write.
 */
export function planMigration(root: string, ...records: MigrationRecord[]): Plan {
  if (records.length === 0) throw new Error('no retired API is recorded, so nothing was checked')
  const project = new Project(root)
  project.requireValid()

  const plan: Plan = { changes: [], removals: [], blockers: [], notes: [] }
  const targets: Target[] = []
  const removed = new Set<string>()
  for (const record of records) {
    const replacement = requireReplacement(project, record)
    const { present, blockers, notes } = inspectFiles(project, record)
    plan.blockers.push(...blockers)
    plan.notes.push(...notes)
    if (!present.includes(record.legacy.file)) {
      for (const file of present) plan.blockers.push({
        file, line: 1, rule: 'retired-file', message: 'the migration already ran; review this example before deleting it',
      })
      continue
    }

    const legacy = findExport(project, record.legacy.file, record.legacy.name)
    if (!legacy) throw new Error(`${record.legacy.file} does not export ${record.legacy.name}`)
    plan.blockers.push(...findOtherExports(project, record))
    for (const file of present) {
      if (removed.has(file) || records.some(({ replacement }) => replacement.file === file)) {
        throw new Error(`conflicting migrations for ${file}`)
      }
      if (file.split('/').includes('generated')) plan.blockers.push(generatedFile(file))
      removed.add(file)
      // Use the same text we parsed, including for files we intend to delete.
      const before = project.program.getSourceFile(join(project.root, file))?.text ?? readFileSync(join(project.root, file), 'utf8')
      plan.removals.push({ file, before })
    }
    targets.push({ record, legacy, replacement })
  }

  if (targets.length === 0) return sorted(plan)
  for (const source of project.sources) {
    const file = pathOf(project, source)
    if (removed.has(file)) continue
    const edits = targets.flatMap((target) => {
      const references = findReferences(project, source, target)
      plan.blockers.push(...references.blockers)
      plan.notes.push(...references.notes)
      return references.edits
    })
    if (edits.length === 0) continue
    if (file.split('/').includes('generated')) plan.blockers.push(generatedFile(file))
    const lines = [...new Set(edits.map(({ start }) => lineOf(source, start)))].toSorted((a, b) => a - b)
    plan.changes.push({ file, before: source.text, after: applyEdits(source.text, edits), lines })
  }
  if (plan.blockers.length === 0) plan.blockers.push(...project.typeErrors(resultOf(plan)))
  return sorted(plan)
}

const generatedFile = (file: string): Finding => ({
  file, line: 1, rule: 'generated-file', message: 'update the generator and regenerate this file first',
})

/** Writes a plan. Throws, before it writes anything, if the plan is blocked or a file has changed since. */
export function applyPlan(root: string, { changes, removals, blockers }: Plan): void {
  if (blockers.length > 0) throw new Error(`blocked by ${blockers.length} finding(s), so nothing was written`)
  for (const { file, before } of [...changes, ...removals]) {
    if (readFileSync(join(root, file), 'utf8') !== before) throw new Error(`${file} changed since the plan was made`)
  }
  for (const { file, after } of changes) writeFileSync(join(root, file), after)
  for (const { file } of removals) rmSync(join(root, file))
}

const resultOf = ({ changes, removals }: Plan): Map<string, string | null> =>
  new Map([...changes.map(({ file, after }) => [file, after] as const), ...removals.map(({ file }) => [file, null] as const)])

function applyEdits(text: string, edits: readonly Edit[]): string {
  // An insertion goes before a replacement that starts at the same place.
  const ordered = edits.toSorted((a, b) => a.start - b.start || a.end - b.end)
  const starts = [...ordered.map(({ start }) => start), text.length]
  if (ordered.some(({ end }, index) => end > (starts[index + 1] ?? end))) throw new Error('two edits overlap')
  return text.slice(0, starts[0]) + ordered.map((edit, index) => edit.text + text.slice(edit.end, starts[index + 1])).join('')
}

/** The old file is deleted whole, so whatever else it exports has to move first. */
function findOtherExports({ root, program, checker }: Project, { legacy }: MigrationRecord): Finding[] {
  const source = program.getSourceFile(join(root, legacy.file))
  const module = source && checker.getSymbolAtLocation(source)
  if (!module) return []
  return checker.getExportsOfModule(module).filter(({ name }) => name !== legacy.name).map(({ name, declarations = [] }) => {
    const [node] = declarations
    return {
      file: legacy.file, line: node?.getSourceFile() === source ? lineOf(source, node.getStart(source)) : 1,
      rule: 'other-exports', message: `move ${name} elsewhere first; this file will be deleted`,
    }
  })
}

function sorted({ changes, removals, blockers, notes }: Plan): Plan {
  const byPlace = (a: Finding, b: Finding): number => byText(a.file, b.file) || a.line - b.line
  return {
    changes: changes.toSorted((a, b) => byText(a.file, b.file)),
    removals,
    blockers: blockers.toSorted(byPlace),
    notes: notes.toSorted(byPlace),
  }
}

const byText = (a: string, b: string): number => Number(a > b) - Number(a < b)
