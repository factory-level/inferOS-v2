// Finds the functions in a TypeScript file and reduces each to the text that gets compared.
//
// `typescript6` is this repo's alias for the last TypeScript with a JavaScript compiler API.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript6";
import type { FunctionInFile } from "./ports.ts";

/**
 * Bodies with fewer syntax nodes than this are skipped: about one expression, such as a clamp or a
 * call with one changed argument. inferOS/docs/duplicates.md explains the number.
 */
const MINIMUM_BODY_NODES = 20;

type FunctionWithBody = ts.FunctionLikeDeclaration & { readonly body: ts.ConciseBody };

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });

function hasBody(node: ts.Node): node is FunctionWithBody {
  return ts.isFunctionLike(node) && "body" in node && node.body !== undefined;
}

function countNodes(node: ts.Node): number {
  let count = 1;
  ts.forEachChild(node, (child) => {
    count += countNodes(child);
  });
  return count;
}

function nameText(name: ts.Node | undefined): string | undefined {
  if (!name) return undefined;
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return ts.isComputedPropertyName(name) ? "[computed]" : undefined;
}

/** The name a node contributes to the qualified symbol of whatever is inside it. */
function ownName(node: ts.Node): string | undefined {
  if (ts.isConstructorDeclaration(node)) return "constructor";
  if (ts.isGetAccessorDeclaration(node)) return `get ${nameText(node.name)}`;
  if (ts.isSetAccessorDeclaration(node)) return `set ${nameText(node.name)}`;
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isClassLike(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isVariableDeclaration(node) ||
    ts.isModuleDeclaration(node)
  ) {
    return nameText(node.name);
  }
  return undefined;
}

/**
 * Whether a function is worth indexing on its own. Unnamed callbacks are compared as part of the
 * function around them.
 */
function isNamed(node: FunctionWithBody): boolean {
  if (ownName(node) !== undefined) return true;
  if (ts.isFunctionDeclaration(node)) return true; // `export default function () {}`
  let parent: ts.Node = node.parent;
  while (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent)) {
    parent = parent.parent;
  }
  return (
    ts.isVariableDeclaration(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isExportAssignment(parent)
  );
}

/**
 * Maps every name declared inside the function (parameters, variables, type parameters) to a
 * numbered placeholder, and the function's own name to `self`.
 */
function localNames(fn: FunctionWithBody): Map<string, string> {
  const names = new Map<string, string>();
  if (ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn)) {
    if (fn.name) names.set(fn.name.text, "self");
  }
  let next = 0;
  const add = (name: ts.Node | undefined) => {
    if (name && ts.isIdentifier(name) && !names.has(name.text)) names.set(name.text, `v${next++}`);
  };
  const visit = (node: ts.Node) => {
    if (
      ts.isParameter(node) ||
      ts.isVariableDeclaration(node) ||
      ts.isBindingElement(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isClassLike(node) ||
      ts.isTypeParameterDeclaration(node)
    ) {
      add(node.name);
    }
    ts.forEachChild(node, visit);
  };
  visit(fn);
  return names;
}

/** True when an identifier names a member of something else rather than referring to a variable. */
function isMemberName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isQualifiedName(parent)) return parent.right === node;
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  return (
    (ts.isPropertyAssignment(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isAccessor(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isEnumMember(parent) ||
      ts.isJsxAttribute(parent)) &&
    parent.name === node
  );
}

/**
 * Prints a function with comments and original formatting gone and local names replaced by
 * placeholders in order of declaration, so that renaming alone leaves the text unchanged.
 * Names from outside, such as properties and imported functions, carry meaning and stay.
 */
function normalizedText(fn: FunctionWithBody, sourceFile: ts.SourceFile): string {
  const names = localNames(fn);
  const { factory } = ts;
  // A method's name is no local variable, but renaming the method must not change the text either.
  const memberName = ts.isMethodDeclaration(fn) || ts.isAccessor(fn) ? fn.name : undefined;
  const result = ts.transform<ts.Node>(fn, [
    (context) => (root) => {
      const visit = (node: ts.Node): ts.Node => {
        if (node === memberName) return factory.createIdentifier("self");
        if (ts.isShorthandPropertyAssignment(node)) {
          const replacement = names.get(node.name.text);
          if (replacement) {
            return factory.createPropertyAssignment(node.name.text, factory.createIdentifier(replacement));
          }
        }
        if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
          const { name, propertyName, dotDotDotToken, initializer } = node;
          if (ts.isIdentifier(name) && !propertyName && !dotDotDotToken) {
            return factory.createBindingElement(
              undefined,
              name.text,
              names.get(name.text) ?? name.text,
              initializer && ts.visitNode(initializer, visit, ts.isExpression),
            );
          }
        }
        if (ts.isIdentifier(node) && !isMemberName(node)) {
          const replacement = names.get(node.text);
          if (replacement) return factory.createIdentifier(replacement);
        }
        return ts.visitEachChild(node, visit, context);
      };
      return visit(root);
    },
  ]);
  try {
    // The printer keeps a body on one line or on several, as it was written. That is only formatting.
    const [root = fn] = result.transformed;
    return printer.printNode(ts.EmitHint.Unspecified, root, sourceFile).replace(/\s+/g, " ");
  } finally {
    result.dispose();
  }
}

/** Identifies this extractor's behaviour, so results saved by an earlier version of this file are not reused. */
export const EXTRACTOR_ID = createHash("sha256")
  .update(ts.version)
  .update(readFileSync(import.meta.filename))
  .digest("hex");

/** Finds every named function with a body of at least `minimumNodes` syntax nodes, in source order. */
export function extractFunctions(file: string, source: string, minimumNodes = MINIMUM_BODY_NODES): FunctionInFile[] {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const functions: FunctionInFile[] = [];
  const used = new Map<string, number>();

  const visit = (node: ts.Node, path: readonly string[]) => {
    const own = ownName(node);
    let inner = own === undefined ? path : [...path, own];
    if (hasBody(node) && isNamed(node)) {
      if (inner.length === 0) inner = ["default"];
      if (countNodes(node.body) >= minimumNodes) {
        const base = inner.join(".");
        const seen = (used.get(base) ?? 0) + 1;
        used.set(base, seen);
        const text = normalizedText(node, sourceFile);
        functions.push({
          symbol: seen === 1 ? base : `${base}~${seen}`,
          line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
          endLine: sourceFile.getLineAndCharacterOfPosition(node.end).line + 1,
          text,
          fingerprint: createHash("sha256").update(text).digest("hex"),
        });
      }
    }
    ts.forEachChild(node, (child) => visit(child, inner));
  };
  visit(sourceFile, []);
  return functions;
}

/** Describes the first syntax error in a file, or returns undefined when it parses cleanly. */
export function syntaxError(file: string, source: string): string | undefined {
  const { diagnostics = [] } = ts.transpileModule(source, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.Preserve },
  });
  const first = diagnostics.find((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  return first && ts.flattenDiagnosticMessageText(first.messageText, " ");
}
