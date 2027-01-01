// Loads a TypeScript project for the migration, as it is on disk or with planned changes laid over it.

import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript6'
import type { MigrationRecord } from './record.ts'

/** One place in a file that somebody has to look at. */
export interface Finding {
  /** Relative to the project folder. */
  file: string
  line: number
  rule: string
  message: string
}

/** One configuration and symbol graph for the whole migration, including its dry run. */
export class Project {
  readonly root: string
  readonly program: ts.Program
  readonly checker: ts.TypeChecker
  readonly sources: ts.SourceFile[]
  readonly #config: ts.ParsedCommandLine

  constructor(folder: string) {
    // TypeScript names its source files by absolute path, even for a relative --project argument.
    this.root = resolve(folder)
    this.#config = readConfig(join(this.root, 'tsconfig.json'))
    this.program = this.#compile(new Map())
    this.checker = this.program.getTypeChecker()
    this.sources = this.program.getSourceFiles().filter(isEditable)
  }

  /** A plan needs sound symbols. A clean diagnostic also needs evidence that references resolved. */
  requireValid(): void {
    const [broken] = this.typeErrors()
    if (broken) throw new Error(`the project has to type-check first: ${broken.file}:${broken.line} ${broken.message}`)
  }

  /** Check either the original sources or the complete set of proposed writes and deletions. */
  typeErrors(changes?: ReadonlyMap<string, string | null>): Finding[] {
    const program = changes ? this.#compile(changes) : this.program
    const errors = [...program.getGlobalDiagnostics()]
    for (const source of program.getSourceFiles().filter(isEditable)) {
      errors.push(...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source))
    }
    return errors.map((diagnostic) => ({
      file: diagnostic.file ? pathOf(this, diagnostic.file) : 'tsconfig.json',
      line: diagnostic.file ? lineOf(diagnostic.file, diagnostic.start ?? 0) : 1,
      rule: 'type-error',
      message: describe(diagnostic),
    }))
  }

  #compile(changes: ReadonlyMap<string, string | null>): ts.Program {
    const { fileNames, options } = this.#config
    const overlay = new Map<string, string | null>()
    for (const [file, text] of changes) overlay.set(join(this.root, file), text)
    return ts.createProgram({
      rootNames: fileNames.filter((path) => overlay.get(path) !== null),
      options,
      host: createHost(options, overlay),
    })
  }
}

/** TypeScript 6 reads the config here and lacks some options of the build's TypeScript 7. */
const UNKNOWN_OPTION = 5023

const isEditable = ({ fileName, isDeclarationFile }: ts.SourceFile): boolean =>
  !isDeclarationFile && !fileName.includes('/node_modules/')

function readConfig(path: string): ts.ParsedCommandLine {
  const fail = (diagnostic: ts.Diagnostic): never => {
    throw new Error(`tsconfig.json: ${describe(diagnostic)}`)
  }
  const config = ts.getParsedCommandLineOfConfigFile(path, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: fail })
  if (!config) throw new Error(`cannot read ${path}`)
  config.errors.filter(({ code }) => code !== UNKNOWN_OPTION).forEach(fail)
  return config
}

/** TypeScript's own library files, which never change while this runs. Parsing them takes most of a load. */
const libraries = new Map<string, ts.SourceFile | undefined>()

function createHost(options: ts.CompilerOptions, overlay: ReadonlyMap<string, string | null>): ts.CompilerHost {
  const host = ts.createCompilerHost(options, true)
  const { readFile, fileExists, getSourceFile } = host
  const libraryFolder = dirname(ts.getDefaultLibFilePath(options))
  host.readFile = (path) => (overlay.has(path) ? overlay.get(path) ?? undefined : readFile(path))
  host.fileExists = (path) => (overlay.has(path) ? overlay.get(path) !== null : fileExists(path))
  host.getSourceFile = (path, version, ...rest) => {
    if (dirname(path) !== libraryFolder) return getSourceFile(path, version, ...rest)
    const key = `${JSON.stringify(version)} ${path}`
    if (!libraries.has(key)) libraries.set(key, getSourceFile(path, version, ...rest))
    return libraries.get(key)
  }
  return host
}

/** The path of a source file from the project folder. Starts with `..` when it is outside. */
export const pathOf = ({ root }: Project, { fileName }: ts.SourceFile): string => relative(root, fileName).split(sep).join('/')

export const isInside = (path: string): boolean => !path.startsWith('..')

/** The line, counted from 1, at which `position` is. */
export const lineOf = (source: ts.SourceFile, position: number): number =>
  source.getLineAndCharacterOfPosition(position).line + 1

/** Follows imports and re-exports to what a symbol really is. */
export const resolveAlias = (checker: ts.TypeChecker, symbol: ts.Symbol | undefined): ts.Symbol | undefined =>
  (symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol)

/** The exported function `name` in `file`, or undefined when either is missing. */
export function findExport({ root, program, checker }: Project, file: string, name: string): ts.Symbol | undefined {
  const source = program.getSourceFile(join(root, file))
  const module = source && checker.getSymbolAtLocation(source)
  return resolveAlias(checker, module && checker.tryGetMemberInModuleExports(name, module))
}

/** Returns the replacement. Throws when it is missing, because there is then nothing to point callers to. */
export function requireReplacement(project: Project, { replacement: { file, name } }: MigrationRecord): ts.Symbol {
  const found = findExport(project, file, name)
  if (!found) throw new Error(`${file} does not export ${name}, the replacement`)
  const signatures = project.checker.getTypeOfSymbol(found).getCallSignatures()
  if (!signatures.some((signature) => signature.getParameters().length === 1)) {
    throw new Error(`${file} must export a function ${name} that takes one argument`)
  }
  return found
}

/** The string that names a module in `import(…)`, `require(…)` or `import('…').Type`. */
export function inlineModule(node: ts.Node): ts.StringLiteralLike | undefined {
  if (ts.isImportTypeNode(node)) {
    return ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal) ? node.argument.literal : undefined
  }
  if (ts.isExternalModuleReference(node)) return ts.isStringLiteralLike(node.expression) ? node.expression : undefined
  if (!ts.isCallExpression(node)) return undefined
  const { expression, arguments: [argument] } = node
  const loads = expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(expression) && expression.text === 'require')
  return loads && argument && ts.isStringLiteralLike(argument) ? argument : undefined
}

// Compiler messages can quote source text and values. Report just the diagnostic code and its location.
function describe({ code }: ts.Diagnostic): string {
  return `TS${code}`
}
