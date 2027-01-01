import { existsSync, globSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import ts from 'typescript6'
import { inlineModule, isInside, lineOf, pathOf, Project, requireReplacement, resolveAlias, type Finding } from './project.ts'
import { hint, type MigrationRecord } from './record.ts'
import { OLD_NAME, wholeWord } from './references.ts'

/**
 * Finds code that still uses, or again uses, a retired function, and names its replacement. The compiler
 * also rejects such code once the old file is gone, but cannot say what to call instead.
 */
export function findRetiredUses(root: string, records: readonly MigrationRecord[]): Finding[] {
  if (records.length === 0) throw new Error('no retired API is recorded, so nothing was checked')
  const project = new Project(root)
  const findings = records.flatMap((record) => {
    const replacement = requireReplacement(project, record)
    const { present, blockers } = inspectFiles(project, record)
    const back = present
      .map((file): Finding => ({ file, line: 1, rule: 'retired-file', message: `delete this file; ${hint(record)}` }))
    const uses = project.sources.filter((source) => pathOf(project, source) !== record.legacy.file)
      .flatMap((source) => findInFile(project, source, record, replacement))
    return [...back, ...uses, ...blockers]
  })
  // A retired import itself causes compiler errors. Give the actionable diagnostic priority.
  if (findings.length === 0) project.requireValid()
  return findings
}

function findInFile(project: Project, source: ts.SourceFile, record: MigrationRecord, replacement: ts.Symbol): Finding[] {
  const { checker } = project
  const { legacy } = record
  const signatures = checker.getTypeOfSymbol(replacement).getCallSignatures()
  const file = pathOf(project, source)
  const findings: Finding[] = []
  const report = (node: ts.Node): void => {
    findings.push({ file, line: lineOf(source, node.getStart(source)), rule: 'retired-api', message: hint(record) })
  }

  const moduleFile = (module: ts.Symbol | undefined): string | undefined => {
    const declaration = module?.declarations?.find(ts.isSourceFile)
    return declaration && pathOf(project, declaration)
  }
  // Once the old file is gone its module no longer resolves, so the path is compared as well.
  const namesOldFile = (specifier: ts.StringLiteralLike): boolean =>
    moduleFile(checker.getSymbolAtLocation(specifier)) === legacy.file
    || namesLegacyPath(file, specifier.text, legacy.file)
  /** Whether one of our modules is asked for the old name and does not have it. */
  const lacksOldName = (symbol: ts.Symbol | undefined): boolean => {
    const module = resolveAlias(checker, symbol)
    const path = moduleFile(module)
    return module !== undefined && path !== undefined && isInside(path) && !path.includes('node_modules/')
      && !checker.tryGetMemberInModuleExports(legacy.name, module)
  }

  const visit = (node: ts.Node): void => {
    const isDeclaration = ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
    const specifier = isDeclaration ? node.moduleSpecifier : inlineModule(node)
    if (specifier && ts.isStringLiteralLike(specifier) && namesOldFile(specifier)) return report(node)
    if (isDeclaration) {
      const clause = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause
      if (!specifier || !clause || !('elements' in clause) || !lacksOldName(checker.getSymbolAtLocation(specifier))) return
      for (const element of clause.elements) {
        if ((element.propertyName ?? element.name).text === legacy.name) report(element)
      }
      return
    }
    const asksForOldName = (ts.isPropertyAccessExpression(node) && node.name.text === legacy.name)
      || (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
        && node.argumentExpression.text === legacy.name)
    if (asksForOldName && lacksOldName(checker.getTypeAtLocation(node.expression).getSymbol())) report(node)
    if (ts.isCallExpression(node)) {
      // A barrel can keep an alias such as `price`. Follow the signature to the replacement even
      // when neither its name nor the retired name occurs at the call site.
      const signature = checker.getResolvedSignature(node)
      const declaration = signature?.declaration
      if (signature && declaration && signatures.some((known) => known.declaration === declaration)) {
        const [parameter] = signature.getParameters()
        const [argument] = node.arguments
        if (!argument || node.arguments.length > 1 || (parameter && !ts.isSpreadElement(argument)
          && !checker.isTypeAssignableTo(checker.getTypeAtLocation(argument), checker.getTypeOfSymbol(parameter)))) {
          report(node)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return findings
}

function namesLegacyPath(file: string, specifier: string, legacy: string): boolean {
  const withoutExtension = (path: string) => path.replace(/\.[jt]s$/, '')
  return specifier.startsWith('.') && withoutExtension(posix.join(posix.dirname(file), specifier)) === withoutExtension(legacy)
}

/** Planning and checking must agree about files left out of the TypeScript project. */
export function inspectFiles(project: Project, record: MigrationRecord) {
  const { legacy } = record
  const present = [legacy.file, ...record.alsoRemove].filter((file) => existsSync(join(project.root, file)))
  const read = new Set(project.sources.map((source) => pathOf(project, source)))
  const blockers: Finding[] = []
  const notes: Finding[] = []
  const files = globSync('**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,md,mdx}', {
    cwd: project.root, exclude: (path) => /(?:^|\/)node_modules(?:\/|$)/.test(path),
  })
  for (const file of files) {
    if (read.has(file) || present.includes(file)) continue
    const text = readFileSync(join(project.root, file), 'utf8')
    if (/\.mdx?$/.test(file)) {
      for (const { index } of text.matchAll(wholeWord(legacy.name))) {
        notes.push({ file, line: text.slice(0, index).split('\n').length, rule: 'old-name-in-text', message: OLD_NAME })
      }
      continue
    }
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const inspect = (node: ts.Node): void => {
      const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier : inlineModule(node)
      if ((specifier && ts.isStringLiteralLike(specifier) && namesLegacyPath(file, specifier.text, legacy.file)) ||
        (ts.isIdentifier(node) && node.text === legacy.name)) {
        blockers.push({
          file, line: lineOf(source, node.getStart(source)), rule: 'not-type-checked',
          message: `tsconfig.json leaves this reference out; ${hint(record)}`,
        })
        return
      }
      ts.forEachChild(node, inspect)
    }
    inspect(source)
  }
  return { present, blockers, notes }
}
