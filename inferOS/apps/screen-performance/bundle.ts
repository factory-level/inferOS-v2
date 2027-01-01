/** Builds the draft page as a browser would receive it, and weighs it. Nothing is written to disk. */
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build, version, type Plugin } from 'vite'
import { startRecord } from '../../infra/performance/machine.ts'
import type { OperationRecord, RunRecord } from '../../libs/performance-budget/index.ts'
import type { BuiltScreen } from '../draft-screen/server.ts'
import { bundleBudget } from './budgets.ts'

/** Pages with a planted mistake. Each one breaks a different budget. */
export const PAGE_FAULTS = [
  /** Ships 24 KiB that do not compress and that nothing uses. */
  'oversized',
  /** Waits before it opens the draft, except on a reload, which is the control. Barely larger. */
  'delayed',
  /** Takes Save out of the keyboard order. As fast and as small as the real page. */
  'unreachable-save',
] as const
export type PageFault = (typeof PAGE_FAULTS)[number]
const DELAY_MS = 1_500

const APPS = join(import.meta.dirname, '..')
const PAGE = 'draft-screen/index.html'
const PADDING = 'planted/unused-padding.js'
const WAIT = `if (performance.getEntriesByType('navigation')[0].type !== 'reload') await new Promise((resolve) => setTimeout(resolve, ${DELAY_MS}))`
const SETTINGS = { page: PAGE, bundler: `vite ${version}`, minify: 'esbuild', compression: 'gzip level 9, calculated' }

export interface BuiltPage extends BuiltScreen {
  /** Bytes each module adds to the scripts before they are minified. */
  modules: ReadonlyMap<string, number>
}

export async function buildPage(fault?: PageFault): Promise<BuiltPage> {
  const result = await build({
    // No project config and no `.env` file, so the same sources always give the same bytes.
    configFile: false, envDir: false, root: APPS, logLevel: 'silent', plugins: fault ? [plant(fault)] : [],
    build: { write: false, minify: 'esbuild', rollupOptions: { input: join(APPS, PAGE) } },
  })
  if (Array.isArray(result) || !('output' in result)) throw new Error('the build gave no single output')
  const modules = new Map<string, number>()
  const files = new Map<string, string>()
  let html: string | undefined
  for (const file of result.output) {
    const content = file.type === 'chunk' ? file.code : Buffer.from(file.source).toString()
    if (file.fileName === PAGE) html = content
    else files.set(file.fileName, content)
    if (file.type !== 'chunk') continue
    for (const [id, { renderedLength }] of Object.entries(file.modules)) {
      if (renderedLength > 0) modules.set(nameModule(id), renderedLength)
    }
  }
  if (html === undefined) throw new Error('the build gave no page')
  return { html, files, modules }
}

/** A path from `inferOS/apps`, without the bundler's own markers. */
const nameModule = (id: string): string =>
  (id.startsWith('\0') ? id.slice(1) : relative(APPS, id)).replace(/\?html-proxy&/, ' inline script ')

/** What a page loads before anything is clicked is initial. Every other script is lazy. */
export function weighPage({ html, files }: BuiltScreen): OperationRecord[] {
  const linked = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="\/([^"]+)"/g)].flatMap(([, path]) => path ?? [])
  const unknown = linked.find((path) => !files.has(path))
  if (unknown !== undefined) throw new Error(`the page loads ${unknown}, which was not built`)
  // An empty page would weigh nothing and look perfect.
  if (linked.length === 0) throw new Error('the page loads nothing')
  const contents = (type: RegExp, initial: boolean) => [...files]
    .filter(([path]) => type.test(path) && linked.includes(path) === initial).map(([, content]) => content)
  const inlineStyles = [...html.matchAll(/<style>([^]*?)<\/style>/g)].flatMap(([, css]) => css ?? [])
  const plain = (parts: readonly string[]) => [[parts.reduce((sum, part) => sum + Buffer.byteLength(part), 0)]]
  const zipped = (parts: readonly string[]) => [[parts.reduce((sum, part) => sum + gzipSync(part, { level: 9 }).length, 0)]]
  const scripts = contents(/\.m?js$/, true)
  const styles = [...inlineStyles, ...contents(/\.css$/, true)]
  const lazy = contents(/\.m?js$/, false)
  return [
    {
      operation: 'initial', attempts: 1, broken: [], metrics: {
        jsBytes: plain(scripts), jsGzipBytes: zipped(scripts), cssBytes: plain(styles), cssGzipBytes: zipped(styles),
        htmlGzipBytes: zipped([html]), files: [[1 + linked.length]],
      },
    },
    { operation: 'lazy', attempts: 1, broken: [], metrics: { jsBytes: plain(lazy), jsGzipBytes: zipped(lazy), files: [[lazy.length]] } },
  ]
}

export async function measureBundle({ fault, trigger, command }: { fault?: PageFault; trigger: string; command: string }): Promise<RunRecord> {
  const finish = startRecord(false)
  const page = await buildPage(fault)
  const modules = [...page.modules].map(([path, bytes]) =>
    ({ operation: `module ${path}`, attempts: 1, broken: [], metrics: { renderedBytes: [[bytes]] } }))
  return finish({
    evidence: 'measured', reason: null, owner: bundleBudget.owner, trigger, command,
    workload: { ...bundleBudget.workload, settings: SETTINGS }, operations: [...weighPage(page), ...modules],
  })
}

function plant(fault: PageFault): Plugin {
  const edits: Record<PageFault, [target: string, replacement: string]> = {
    oversized: ['startScreen({', `import '${PADDING}'\n    startScreen({`],
    delayed: ['startScreen({', `${WAIT}\n    startScreen({`],
    'unreachable-save': ['<button id="save"', '<button id="save" tabindex="-1"'],
  }
  const [target, replacement] = edits[fault]
  return {
    name: `plant-${fault}`,
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (!html.includes(target)) throw new Error('the page no longer has the place where this fault is planted')
        return html.replace(target, replacement)
      },
    },
    resolveId: (id) => (id === PADDING ? `\0${PADDING}` : undefined),
    load: (id) => (id === `\0${PADDING}` ? `globalThis.unusedPadding = '${padding()}'` : undefined),
  }
}

/** 24 KiB that look random and are the same every time. */
function padding(): string {
  let text = ''
  for (let block = 0; text.length < 24 * 1024; block += 1) text += createHash('sha512').update(String(block)).digest('base64')
  return text.slice(0, 24 * 1024)
}
