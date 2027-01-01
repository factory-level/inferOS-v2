// Finds every reference to the retired function in one file by symbol, never by name, and says how to
// rewrite it. What it cannot rewrite safely becomes a blocker.

import { posix } from 'node:path'
import ts from 'typescript6'
import { inlineModule, isInside, lineOf, pathOf, resolveAlias, type Finding, type Project } from './project.ts'
import type { MigrationRecord } from './record.ts'

/** Replaces the text from `start` to `end`. They are equal for an insertion. */
export interface Edit {
  start: number
  end: number
  text: string
}

/** What to look for. */
export interface Target {
  record: MigrationRecord
  legacy: ts.Symbol
  replacement: ts.Symbol
}

export interface FileReferences {
  edits: Edit[]
  blockers: Finding[]
  notes: Finding[]
}

export function findReferences(project: Project, source: ts.SourceFile, { record, legacy, replacement }: Target): FileReferences {
  const { checker } = project
  const file = pathOf(project, source)
  const { name: oldName } = record.legacy
  const { name: newName, parameters } = record.replacement
  const edits: Edit[] = []
  const blockers: Finding[] = []
  const notes: Finding[] = []

  const report = (list: Finding[], node: ts.Node, rule: string, message: string): void => {
    list.push({ file, line: lineOf(source, node.getStart(source)), rule, message })
  }
  const block = (node: ts.Node, message: string): void => report(blockers, node, 'ambiguous', message)
  const replace = (node: ts.Node, text: string): void => {
    if (node.getText(source) !== text) edits.push({ start: node.getStart(source), end: node.end, text })
  }

  /** Replacing the whole specifier would discard comments beside `as`. */
  const rename = (element: ts.ImportSpecifier | ts.ExportSpecifier, from: string, to: string): void => {
    if (element.propertyName) {
      if (element.propertyName.text !== from) replace(element.propertyName, from)
      if (element.name.text !== to) replace(element.name, to)
    } else {
      replace(element.name, from === to ? from : `${from} as ${to}`)
    }
  }

  const isLegacy = (symbol: ts.Symbol | undefined): boolean => resolveAlias(checker, symbol) === legacy
  const exportOf = (module: ts.Symbol, name: string) => resolveAlias(checker, checker.tryGetMemberInModuleExports(name, module))
  const publishes = (module: ts.Symbol | undefined): boolean =>
    module !== undefined && (module.flags & ts.SymbolFlags.ValueModule) !== 0 && checker.getExportsOfModule(module).some(isLegacy)
  const isLegacyFile = (module: ts.Symbol | undefined): boolean =>
    module?.declarations?.some((node) => ts.isSourceFile(node) && pathOf(project, node) === record.legacy.file) ?? false

  // A module that publishes the function under its own name will publish the new name instead.
  const publicName = (name: string): string => (name === oldName ? newName : name)
  const self = checker.getSymbolAtLocation(source)
  const alreadyPublished = self && exportOf(self, newName)
  if (self && isLegacy(exportOf(self, oldName)) && alreadyPublished && alreadyPublished !== replacement) {
    report(blockers, source, 'name-conflict', `this module already exports another ${newName}`)
  }

  const identifiers = new Set<string>()
  const identifierStarts = new Set<number>()
  const collect = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      identifiers.add(node.text)
      identifierStarts.add(node.getStart(source))
    }
    ts.forEachChild(node, collect)
  }
  collect(source)

  /** What an import is called in this file afterwards. It keeps the old name if the new one is in use here. */
  const localName = (symbol: ts.Symbol | undefined, current: string): string => {
    const renamed = symbol?.declarations?.some((node) => ts.isImportSpecifier(node) && !node.propertyName) ?? false
    return renamed && current === oldName && !identifiers.has(newName) ? newName : current
  }

  const repoint = (specifier: ts.Expression): void => {
    if (!ts.isStringLiteral(specifier) || !specifier.text.startsWith('.')) {
      block(specifier, 'the old file is imported by an alias; import it by a relative path first')
      return
    }
    const path = posix.relative(posix.dirname(file), record.replacement.file)
    const extension = /\.[jt]s$/.exec(specifier.text)?.[0] ?? ''
    const text = `${path.startsWith('.') ? '' : './'}${path.replace(/\.ts$/, extension)}`
    edits.push({ start: specifier.getStart(source) + 1, end: specifier.end - 1, text })
  }

  const visitImport = (node: ts.ImportDeclaration): void => {
    const module = checker.getSymbolAtLocation(node.moduleSpecifier)
    if (!publishes(module)) return
    const { importClause } = node
    const fromLegacy = isLegacyFile(module)
    if (!importClause || (fromLegacy && importClause.name)) {
      if (fromLegacy) block(node, 'this import does not name the function')
      return
    }
    const bindings = importClause.namedBindings
    const elements = bindings && ts.isNamedImports(bindings) ? bindings.elements : []
    for (const element of elements) {
      if (!isLegacy(checker.getSymbolAtLocation(element.name))) continue
      if (importClause.isTypeOnly || element.isTypeOnly) {
        block(element, 'it is imported as a type, and the new function has another type')
        continue
      }
      const imported = publicName((element.propertyName ?? element.name).text)
      const local = localName(checker.getSymbolAtLocation(element.name), element.name.text)
      rename(element, imported, local)
    }
    if (fromLegacy) repoint(node.moduleSpecifier)
  }

  const visitExport = (node: ts.ExportDeclaration): void => {
    const { exportClause, moduleSpecifier } = node
    const module = moduleSpecifier && checker.getSymbolAtLocation(moduleSpecifier)
    const fromLegacy = isLegacyFile(module)
    const notePublic = (at: ts.Node): void =>
      report(notes, at, 'public-name', 'this module publishes the function, so check who else imports it')

    if (!exportClause) {
      if (!publishes(module)) return
      notePublic(node)
      if (!fromLegacy || !moduleSpecifier) return
      if (node.isTypeOnly) block(node, 'it is exported as a type, and the new function has another type')
      else if (alreadyPublished) removeStatement(node)
      else {
        const star = node.getChildren(source).find((child) => child.kind === ts.SyntaxKind.AsteriskToken)
        if (!star) return block(node, 'cannot locate the star of this export')
        replace(star, `{ ${newName} }`)
        repoint(moduleSpecifier)
      }
      return
    }
    if (ts.isNamespaceExport(exportClause)) {
      if (publishes(module)) block(node, 'the whole module is exported under one name')
      return
    }

    let removed = false
    for (const element of exportClause.elements) {
      const current = (element.propertyName ?? element.name).text
      const local = moduleSpecifier ? undefined : checker.getExportSpecifierLocalTargetSymbol(element)
      const symbol = moduleSpecifier ? checker.getSymbolAtLocation(element.name) : local
      if (publishes(resolveAlias(checker, symbol))) block(element, 'the whole module is exported under one name')
      if (!isLegacy(symbol)) continue
      notePublic(element)
      if (node.isTypeOnly || element.isTypeOnly) {
        block(element, 'it is exported as a type, and the new function has another type')
      } else if (element.name.text === oldName && alreadyPublished) {
        removed = removeElement(node, exportClause.elements, element)
      } else {
        const from = moduleSpecifier ? publicName(current) : localName(local, current)
        rename(element, from, publicName(element.name.text))
      }
    }
    if (fromLegacy && moduleSpecifier && !removed) repoint(moduleSpecifier)
  }

  /** Drop redundant export syntax while retaining comments, including their original line endings. */
  const remove = (start: number, end: number): void => {
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source.text.slice(start, end))
    let trivia = ''
    let commented = false
    for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
      if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) commented = true
      if (token <= ts.SyntaxKind.LastTriviaToken) trivia += scanner.getTokenText()
    }
    edits.push({ start, end, text: commented ? trivia : '' })
  }

  const removeStatement = (node: ts.Node): void => {
    const end = source.text.startsWith('\r\n', node.end) ? node.end + 2 : node.end + Number(source.text[node.end] === '\n')
    remove(node.getStart(source), end)
  }

  /** Returns whether the whole statement went with it. */
  const removeElement = (statement: ts.Node, elements: readonly ts.Node[], element: ts.Node): boolean => {
    const index = elements.indexOf(element)
    const next = elements[index + 1]
    const previous = elements[index - 1]
    if (next) remove(element.getStart(source), next.getStart(source))
    else if (previous) remove(previous.end, element.end)
    else removeStatement(statement)
    return !next && !previous
  }

  const visitCall = (name: ts.Identifier, callee: ts.Expression, symbol: ts.Symbol | undefined): void => {
    const call = callee.parent
    if (!ts.isCallExpression(call) || call.expression !== callee) {
      block(name, 'it is used as a value or a type, and the new function takes other arguments')
      return
    }
    const last = call.arguments.at(-1)
    if (!last || call.typeArguments || call.arguments.length > parameters.length || call.arguments.some(ts.isSpreadElement)) {
      block(name, 'its arguments cannot be matched to names')
      return
    }
    // The access `money.price(…)` uses a public name. A plain call uses this file's own.
    const text = callee === name ? localName(symbol, name.text) : publicName(name.text)
    if (text !== name.text) replace(name, text)
    call.arguments.forEach((argument, index) => {
      const parameter = parameters[index]
      const label = ts.isIdentifier(argument) && argument.text === parameter ? '' : `${parameter}: `
      const start = argument.getStart(source)
      if (index === 0 || label !== '') edits.push({ start, end: start, text: `${index === 0 ? '{ ' : ''}${label}` })
    })
    edits.push({ start: last.end, end: last.end, text: ' }' })
  }

  const visitIdentifier = (node: ts.Identifier): void => {
    const { parent } = node
    const symbol = ts.isShorthandPropertyAssignment(parent) && parent.name === node
      ? checker.getShorthandAssignmentValueSymbol(parent)
      : checker.getSymbolAtLocation(node)
    if (isLegacy(symbol)) {
      visitCall(node, ts.isPropertyAccessExpression(parent) && parent.name === node ? parent : node, symbol)
    } else if (publishes(resolveAlias(checker, symbol))) {
      const isNamespace = symbol?.declarations?.some(ts.isNamespaceImport) ?? false
      if (!isNamespace || !ts.isPropertyAccessExpression(parent) || parent.expression !== node) {
        block(node, 'the whole module is used as a value, so its uses cannot be followed')
      }
    }
  }

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) return visitImport(node)
    if (ts.isExportDeclaration(node)) return visitExport(node)
    const loaded = inlineModule(node)
    if (loaded && publishes(checker.getSymbolAtLocation(loaded))) block(node, 'the module is loaded in a way that hides its uses')
    if (ts.isIdentifier(node)) visitIdentifier(node)
    return ts.forEachChild(node, visit)
  }
  visit(source)

  for (const { index } of source.text.matchAll(wholeWord(oldName))) {
    if (identifierStarts.has(index)) continue
    notes.push({ file, line: lineOf(source, index), rule: 'old-name-in-text', message: OLD_NAME })
  }
  if (!isInside(file) && edits.length > 0) {
    report(blockers, source, 'outside-project', 'this file uses the function but is not ours to edit; it needs human review')
    return { edits: [], blockers, notes }
  }
  return { edits, blockers, notes }
}

export const OLD_NAME = 'a comment, string or document names the old function; text is never rewritten'

export const wholeWord = (name: string): RegExp => new RegExp(`(?<![\\w$])${name.replaceAll('$', '\\$')}(?![\\w$])`, 'g')
