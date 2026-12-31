import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { generators } from './generators/index.ts'
import {
  behaviorCases, manifest, MANIFEST_NAME,
  type Manifest, type Output, type RecordedOutput, type RenderedOutput,
} from './manifest.ts'

const FOLDER = 'generated'

export interface Problem {
  /** Relative to the root that was checked. */
  file: string
  message: string
}

export interface Report {
  outputs: number
  /** Files that were rewritten. Always empty for a check. */
  written: string[]
  problems: Problem[]
}

interface Listed {
  folder: string
  output: Output
}

/**
 * Compares every listed output with its source, and rewrites the rendered ones first when `write`
 * is set. Never changes a file that no manifest lists. Throws if it cannot reach a verdict.
 */
export async function processOutputs(root: string, { write }: { write: boolean }): Promise<Report> {
  const files = listFiles(root)
  const listed = listOutputs(root, files)
  const report: Report = { outputs: listed.length, written: [], problems: [] }

  for (const { folder, output } of listed) {
    const file = toPath(relative(root, join(folder, output.output)))
    const unsafe = pathsOf(output).find((path) => !staysInside(folder, path))
    const messages: string[] = []
    if (unsafe !== undefined) {
      messages.push(`${unsafe} is outside the manifest's folder; upstream files keep their own generators`)
    } else if (!toPath(output.output).startsWith(`${FOLDER}/`)) {
      messages.push(`generated files belong in ${FOLDER}/`)
    } else if (output.kind === 'recorded') {
      messages.push(...await checkRecorded(folder, output))
    } else {
      const result = render(folder, output)
      if ('problem' in result) messages.push(result.problem)
      else if (readText(join(folder, output.output)) !== result.text) {
        if (write) {
          mkdirSync(dirname(join(folder, output.output)), { recursive: true })
          writeFileSync(join(folder, output.output), result.text)
          report.written.push(file)
        } else {
          messages.push(`does not match ${output.spec}. Change the spec, not this file, then run: ${output.command}`)
        }
      }
    }
    report.problems.push(...messages.map((message) => ({ file, message })))
  }

  const known = new Set(listed.map(({ folder, output }) => toPath(relative(root, join(folder, output.output)))))
  for (const file of files) {
    if (dirname(file).split('/').includes(FOLDER) && !known.has(file)) {
      report.problems.push({ file, message: `no ${MANIFEST_NAME} lists it. Move handwritten files out of ${FOLDER}/` })
    }
  }
  return report
}

/** The files a regeneration can rebuild from nothing, relative to `root`. */
export function renderedFiles(root: string): string[] {
  return listOutputs(root, listFiles(root))
    .filter(({ output }) => output.kind === 'rendered')
    .map(({ folder, output }) => toPath(relative(root, join(folder, output.output))))
}

/**
 * Accepts new model output: records its hashes and model revision if it still behaves as its cases
 * say. Returns what is wrong, and changes nothing if that is not empty.
 */
export async function recordOutput(manifestPath: string, name: string, modelRevision: string): Promise<string[]> {
  const folder = dirname(manifestPath)
  const current = readManifest(manifestPath)
  const output = current.outputs.find((candidate) => candidate.output === name)
  if (output?.kind !== 'recorded') return [`${name} is not listed as recorded model output`]
  const unsafe = pathsOf(output).find((path) => !staysInside(folder, path))
  if (unsafe !== undefined) return [`${unsafe} is outside the manifest's folder`]

  const code = readText(join(folder, output.output))
  const prompt = readText(join(folder, output.prompt))
  if (code === undefined || prompt === undefined) return ['the output or its prompt is missing']
  const problems = await checkBehavior(folder, output)
  if (problems.length > 0) return problems

  const updated = { ...output, modelRevision, promptSha256: hash(prompt), outputSha256: hash(code) }
  const outputs = current.outputs.map((candidate) => (candidate === output ? updated : candidate))
  writeFileSync(manifestPath, `${JSON.stringify({ ...current, outputs }, null, 2)}\n`)
  return []
}

function render(folder: string, output: RenderedOutput): { text: string } | { problem: string } {
  const generator = generators.get(output.generator)
  if (!generator) return { problem: `there is no generator named ${output.generator}` }
  if (generator.revision !== output.generatorRevision || generator.template !== output.template) {
    return { problem: `the manifest names another version of ${output.generator}; it is now revision ${generator.revision} of ${generator.template}` }
  }
  const spec = readText(join(folder, output.spec))
  if (spec === undefined) return { problem: `its spec ${output.spec} is missing` }
  try {
    return { text: generator.render(spec, output.spec) }
  } catch (error) {
    return { problem: `${output.spec} is not a valid spec: ${messageOf(error)}` }
  }
}

async function checkRecorded(folder: string, output: RecordedOutput): Promise<string[]> {
  const code = readText(join(folder, output.output))
  const prompt = readText(join(folder, output.prompt))
  if (code === undefined) return ['the recorded model output is missing']
  if (prompt === undefined) return [`its prompt ${output.prompt} is missing`]
  const problems: string[] = []
  if (hash(code) !== output.outputSha256) {
    problems.push(`was edited after it was recorded. Change ${output.prompt}, generate it again, then run: ${output.command}`)
  }
  if (hash(prompt) !== output.promptSha256) {
    problems.push(`${output.prompt} changed after this was recorded. Generate it again, then run: ${output.command}`)
  }
  return [...problems, ...await checkBehavior(folder, output)]
}

async function checkBehavior(folder: string, output: RecordedOutput): Promise<string[]> {
  const casesText = readText(join(folder, output.behavior.cases))
  if (casesText === undefined) return [`its behavior cases ${output.behavior.cases} are missing`]
  const cases = behaviorCases.parse(JSON.parse(casesText))
  const path = join(folder, output.output)
  try {
    // The hash gives changed code a new URL, because Node caches modules by URL.
    const loaded: unknown = await import(`${pathToFileURL(path).href}?${hash(readFileSync(path, 'utf8'))}`)
    const run: unknown = Object.entries(loaded ?? {}).find(([name]) => name === output.behavior.export)?.[1]
    if (typeof run !== 'function') return [`does not export a function named ${output.behavior.export}`]
    return cases.flatMap(({ input, expected }) => {
      const actual: unknown = Reflect.apply(run, undefined, [input])
      if (actual === expected) return []
      return [`${output.behavior.export}(${JSON.stringify(input)}) gave ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`]
    })
  } catch (error) {
    return [`could not be run: ${messageOf(error)}`]
  }
}

function listOutputs(root: string, files: readonly string[]): Listed[] {
  const manifests = files.filter((file) => file.split('/').at(-1) === MANIFEST_NAME)
  if (manifests.length === 0) throw new Error(`no ${MANIFEST_NAME} found under ${root}`)
  return manifests.flatMap((file) => {
    const path = join(root, file)
    return readManifest(path).outputs.map((output) => ({ folder: dirname(path), output }))
  })
}

function readManifest(path: string): Manifest {
  try {
    return manifest.parse(JSON.parse(readFileSync(path, 'utf8')))
  } catch (error) {
    throw new Error(`${path} is not a valid manifest: ${messageOf(error)}`, { cause: error })
  }
}

/** Every file under `root` but installed packages, relative to it. Links are listed, not followed. */
export function listFiles(root: string, folder = ''): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules') return []
    const path = folder === '' ? entry.name : `${folder}/${entry.name}`
    return entry.isDirectory() ? listFiles(root, path) : [path]
  })
}

function pathsOf(output: Output): string[] {
  return output.kind === 'rendered'
    ? [output.output, output.spec]
    : [output.output, output.prompt, output.behavior.cases]
}

/** Also false when a link on the way leads out of the folder. */
function staysInside(folder: string, path: string): boolean {
  if (isAbsolute(path) || !isWithin(folder, join(folder, path))) return false
  let existing = join(folder, path)
  // lstat, because existsSync misses a link whose target does not exist yet.
  while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing)
  return isWithin(realpathSync(folder), realpathSync(existing))
}

function isWithin(folder: string, path: string): boolean {
  const route = relative(folder, path)
  return route !== '..' && !route.startsWith(`..${sep}`) && !isAbsolute(route)
}

const readText = (path: string): string | undefined => (existsSync(path) ? readFileSync(path, 'utf8') : undefined)
const hash = (text: string): string => createHash('sha256').update(text).digest('hex')
const toPath = (path: string): string => path.split(sep).join('/')
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
