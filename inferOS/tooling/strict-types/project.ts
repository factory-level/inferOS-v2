import { readdirSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import ts from 'typescript6'
import type { Finding } from './escapes.ts'

/** The fork's sources as the build sees them. */
export type Project = {
  /** The repository root, which finding paths are relative to. */
  root: string
  program: ts.Program
  options: ts.CompilerOptions
  /** The fork-owned files in the build, as absolute paths. */
  files: string[]
}

const CONFIG = 'inferOS/tsconfig.json'
/** Files that are wrong on purpose. `fixtures.test.ts` compiles them. */
const FIXTURES = 'inferOS/tooling/strict-types/fixtures/'
const SOURCE = /\.[cm]?[jt]sx?$/

const REQUIRED = [
  'strict', 'noUncheckedIndexedAccess', 'exactOptionalPropertyTypes', 'noImplicitOverride',
  'noImplicitReturns', 'noFallthroughCasesInSwitch',
] as const
/** `strict` turns these on, but a config can still switch one off by name. */
const PART_OF_STRICT = [
  'noImplicitAny', 'strictNullChecks', 'strictFunctionTypes', 'strictBindCallApply',
  'strictPropertyInitialization', 'strictBuiltinIteratorReturn', 'noImplicitThis',
  'useUnknownInCatchVariables', 'alwaysStrict',
] as const

/** "Cannot find module" and its variants. With one unresolved, its types silently become `any`. */
const UNRESOLVED = new Set([2307, 2688, 2792, 7016])

/** This reads the config with TypeScript 6, which lacks options that the build's TypeScript 7 has. */
const UNKNOWN_OPTION = 5023

/** A path relative to the repository root, with forward slashes. */
export function repositoryPath(root: string, file: string): string {
  return relative(root, file).split(sep).join('/')
}

/** Loads the fork's build. Throws when its types cannot be trusted, for example before an install. */
export function loadProject(root: string): Project {
  const path = join(root, CONFIG)
  const raw = ts.readConfigFile(path, ts.sys.readFile)
  if (raw.error) throw new Error(describe(raw.error))
  const parsed = ts.parseJsonConfigFileContent(raw.config, ts.sys, dirname(path), undefined, path)
  const configError = parsed.errors.find(({ code }) => code !== UNKNOWN_OPTION)
  if (configError) throw new Error(describe(configError))

  const program = ts.createProgram(parsed.fileNames, parsed.options)
  const [globalError] = program.getGlobalDiagnostics()
  if (globalError) throw new Error(describe(globalError))
  const files = parsed.fileNames.filter((file) => program.getSourceFile(file) !== undefined)
  for (const file of files) {
    const unresolved = program.getSemanticDiagnostics(program.getSourceFile(file))
      .find(({ code }) => UNRESOLVED.has(code))
    if (unresolved) throw new Error(`${repositoryPath(root, file)}: ${describe(unresolved)}`)
  }
  return { root, program, options: parsed.options, files }
}

/** Reports a strict compiler setting that is missing or switched off. */
export function settingFindings({ options }: Pick<Project, 'options'>): Finding[] {
  const off = [
    ...REQUIRED.filter((name) => options[name] !== true),
    ...PART_OF_STRICT.filter((name) => options[name] === false),
  ]
  return off.map((name) => ({
    file: CONFIG, line: 1, rule: 'strict-settings', code: name, message: `${name} must stay on`,
  }))
}

/** Reports source files the build leaves out, whose types nothing would check. */
export function uncheckedFiles({ root, files }: Pick<Project, 'root' | 'files'>): Finding[] {
  const inBuild = new Set(files.map((file) => repositoryPath(root, file)))
  return sourceFiles(root, 'inferOS')
    .filter((file) => !inBuild.has(file) && !file.startsWith(FIXTURES))
    .map((file) => ({
      file, line: 1, rule: 'unchecked-file', code: file,
      message: `not type-checked: write it in TypeScript and include it in ${CONFIG}`,
    }))
}

function sourceFiles(root: string, directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' || entry.name.startsWith('.') ? [] : sourceFiles(root, path)
    }
    return SOURCE.test(entry.name) ? [path] : []
  })
}

function describe(diagnostic: ts.Diagnostic): string {
  return `TS${diagnostic.code} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`
}
