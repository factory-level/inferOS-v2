import ts from 'typescript6'

/** One place where a file names another module. */
export interface Reference {
  /** The module named, or undefined when it is computed while running. */
  specifier: string | undefined
  /** Counted from 1. */
  line: number
}

/**
 * Lists every module reference in a source file: static, re-exported, type-only and dynamic
 * imports, `require`, `require.resolve`, `import.meta.resolve` and `/// <reference>`.
 */
export function findReferences(path: string, text: string): Reference[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const found: Reference[] = []
  const add = (specifier: string | undefined, position: number) => {
    found.push({ specifier, line: source.getLineAndCharacterOfPosition(position).line + 1 })
  }
  const addNode = (node: ts.Node) => add(ts.isStringLiteralLike(node) ? node.text : undefined, node.getStart(source))

  // A reference path is relative even without a leading `./`.
  for (const { fileName, pos } of source.referencedFiles) add(/^[./]/.test(fileName) ? fileName : `./${fileName}`, pos)
  for (const { fileName, pos } of source.typeReferenceDirectives) add(fileName, pos)

  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      addNode(node.moduleSpecifier)
    } else if (ts.isExternalModuleReference(node)) {
      addNode(node.expression)
    } else if (ts.isImportTypeNode(node)) {
      addNode(ts.isLiteralTypeNode(node.argument) ? node.argument.literal : node.argument)
    } else if (ts.isCallExpression(node) && loadsModule(node.expression)) {
      const [argument] = node.arguments
      if (argument) addNode(argument)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function loadsModule(callee: ts.Expression): boolean {
  if (callee.kind === ts.SyntaxKind.ImportKeyword) return true
  if (ts.isIdentifier(callee)) return callee.text === 'require'
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'resolve') return false
  const owner = callee.expression
  return ts.isMetaProperty(owner) || (ts.isIdentifier(owner) && owner.text === 'require')
}
