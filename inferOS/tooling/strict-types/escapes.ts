// Finds the ways code can claim a type nobody checked. `tsc` accepts all of these, so it cannot
// report them, and lint rules can be switched off by the kind of comment this looks for.

import ts from 'typescript6'
import { repositoryPath, type Project } from './project.ts'

export type Finding = {
  /** Relative to the repository root. */
  file: string
  line: number
  rule: string
  /** The trimmed source line, which an exception has to match. */
  code: string
  message: string
}

const MESSAGES = {
  'suppression-comment': 'fix the error instead of hiding it',
  'explicit-any': 'use a real type, or `unknown` and validate it',
  'type-assertion': 'validate the value or fix its type; only `as const` is allowed',
  'non-null-assertion': 'handle the missing value',
  'ambient-declaration': 'import the real type instead of declaring one',
  'unsafe-any': 'this value is `any`; assign it to `unknown` and validate it',
  'unchecked-type-argument': 'the call returns whatever type it is told to; ask for `unknown` and validate it',
} as const

type Rule = keyof typeof MESSAGES

const SUPPRESSION = /^[\s/*]*(?:@ts-(?:ignore|expect-error|nocheck)|(?:eslint|oxlint)-disable)/m

/** Every type escape in the project's own files, in file order. */
export function findEscapes({ root, program, files }: Pick<Project, 'root' | 'program' | 'files'>): Finding[] {
  const checker = program.getTypeChecker()
  return files.flatMap((file) => {
    const source = program.getSourceFile(file)
    return source ? findInFile(source, checker, repositoryPath(root, file)) : []
  })
}

function findInFile(source: ts.SourceFile, checker: ts.TypeChecker, file: string): Finding[] {
  const lines = source.text.split(/\r?\n/)
  const findings: Finding[] = []
  const report = (rule: Rule, position: number) => {
    const { line } = source.getLineAndCharacterOfPosition(position)
    findings.push({ file, line: line + 1, rule, code: (lines[line] ?? '').trim(), message: MESSAGES[rule] })
  }

  for (const position of suppressionComments(source)) report('suppression-comment', position)

  const visit = (node: ts.Node): void => {
    const rule = escapeRule(node, checker)
    if (rule) report(rule, node.getStart(source))
    ts.forEachChild(node, visit)
  }
  visit(source)
  return findings.toSorted((a, b) => a.line - b.line)
}

function escapeRule(node: ts.Node, checker: ts.TypeChecker): Rule | undefined {
  if (node.kind === ts.SyntaxKind.AnyKeyword) return 'explicit-any'
  if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
    return ts.isConstTypeReference(node.type) ? undefined : 'type-assertion'
  }
  if (ts.isNonNullExpression(node)) return 'non-null-assertion'
  if ((ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) && node.exclamationToken) {
    return 'non-null-assertion'
  }
  if (node.kind === ts.SyntaxKind.DeclareKeyword) return 'ambient-declaration'
  if (ts.isCallExpression(node) && choosesOwnResult(node, checker)) return 'unchecked-type-argument'
  if (ts.isExpression(node) && leaksAny(node, checker)) return 'unsafe-any'
  return undefined
}

/**
 * Whether an `any` value is used as if its type were known. Passing it to something typed `unknown`
 * is safe. In a chain such as `JSON.parse(text).a.b`, only the start counts.
 */
function leaksAny(node: ts.Expression, checker: ts.TypeChecker): boolean {
  const { parent } = node
  if ('name' in parent && parent.name === node) return false
  // The `import` of `import('./file.ts')` counts as an expression. What it returns is typed.
  if (node.kind === ts.SyntaxKind.ImportKeyword) return false
  if (!isAny(node, checker) || (hasTarget(node) && isAny(node.expression, checker))) return false
  if (hasTarget(parent) && parent.expression === node) return true
  if (ts.isForOfStatement(parent) && parent.expression === node) return true
  if (ts.isVariableDeclaration(parent) && parent.initializer === node && !parent.type) return true
  // Reported as an assertion already.
  if (ts.isAssertionExpression(parent)) return false
  // The whole expression is `any` too, and is judged by where it goes.
  if (ts.isParenthesizedExpression(parent) || ts.isAwaitExpression(parent)) return false
  const expected = checker.getContextualType(node)
  return expected !== undefined
    && (expected.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) === 0
}

function isAny(node: ts.Expression, checker: ts.TypeChecker): boolean {
  return (checker.getTypeAtLocation(node).flags & ts.TypeFlags.Any) !== 0
}

function hasTarget(node: ts.Node): node is ts.PropertyAccessExpression | ts.ElementAccessExpression | ts.CallExpression | ts.NewExpression {
  return ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
    || ts.isCallExpression(node) || ts.isNewExpression(node)
}

/**
 * Whether a generic call's result type is decided by the caller alone, as in `storage.get<User>(key)`
 * or `const user: User = await response.json()`. No argument mentions the type, so nothing checks it.
 */
function choosesOwnResult(call: ts.CallExpression, checker: ts.TypeChecker): boolean {
  const signature = checker.getResolvedSignature(call)
  const declaration = signature?.declaration
  if (!signature || !declaration || ts.isJSDocSignature(declaration)) return false
  const { type, parameters, typeParameters } = declaration
  if (!type || ts.isTypePredicateNode(type)) return false
  return (typeParameters ?? []).some((parameter, index) => {
    const { text } = parameter.name
    if (!mentions(type, text) || parameters.some((one) => mentions(one, text))) return false
    const chosen = call.typeArguments?.[index]
    if (chosen) return chosen.kind !== ts.SyntaxKind.UnknownKeyword && chosen.kind !== ts.SyntaxKind.VoidKeyword
    return !/\b(?:unknown|any)\b/.test(checker.typeToString(signature.getReturnType()))
  })
}

function mentions(node: ts.Node, name: string): boolean {
  return (ts.isIdentifier(node) && node.text === name)
    || (ts.forEachChild(node, (child) => mentions(child, name) || undefined) ?? false)
}

/** Positions of comments that silence the compiler or the linter. Text inside strings is not a comment. */
function suppressionComments(source: ts.SourceFile): number[] {
  const { text } = source
  const found = new Set<number>()
  const visit = (node: ts.Node): void => {
    if (ts.isJSDoc(node) || node.kind === ts.SyntaxKind.JsxText) return
    const children = node.getChildren(source)
    children.forEach(visit)
    if (children.length > 0) return
    const comments = [
      ...ts.getLeadingCommentRanges(text, node.pos) ?? [],
      ...ts.getTrailingCommentRanges(text, node.end) ?? [],
    ]
    for (const { pos, end } of comments) if (SUPPRESSION.test(text.slice(pos, end))) found.add(pos)
  }
  visit(source)
  return [...found]
}
