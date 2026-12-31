import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript6'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { findEscapes, type Finding } from './escapes.ts'

const TYPES = `
export type User = { name: string }
export interface Reply { json<T>(): Promise<T>; body(): Promise<any> }
export interface Store { get<T = unknown>(key: string): T | undefined }
export interface Bag { any: any; list: any[] }
export function save(user: User): void { void user }
export function inspect(value: unknown): void { void value }
export function same<T>(value: T): T { return value }
`

/** Each sample must produce exactly these rules. One program holds them all, to load the libs once. */
const SAMPLES: [name: string, code: string, rules: string[]][] = [
  ['ts-ignore', '// @ts-ignore\nexport const a: User = { name: "a" }', ['suppression-comment']],
  ['ts-expect-error in a block', '/* @ts-expect-error */\nsave({})', ['suppression-comment']],
  ['ts-nocheck', '// @ts-nocheck', ['suppression-comment']],
  ['lint disable at the end of a line', 'inspect(1) // oxlint-disable-line', ['suppression-comment']],
  ['lint disable that names this check', '/* eslint-disable strict-types */', ['suppression-comment']],
  ['any annotation', 'export function f(value: any) { inspect(value) }', ['explicit-any']],
  ['cast', 'export const a = { name: 1 } as unknown', ['type-assertion']],
  ['double cast', 'save(1 as unknown as User)', ['type-assertion', 'type-assertion']],
  ['cast of parsed JSON, reported once', 'export const a = JSON.parse("{}") as User', ['type-assertion']],
  ['angle-bracket cast', 'export const a = <User>{ name: "a" }', ['type-assertion']],
  ['non-null', 'export const f = (user?: User) => user!.name', ['non-null-assertion']],
  ['definite assignment', 'export class A { user!: User }', ['non-null-assertion']],
  ['declare', 'declare const user: User\nsave(user)', ['ambient-declaration']],
  ['parsed JSON given a type', 'export const user: User = JSON.parse("{}")', ['unsafe-any']],
  ['parsed JSON without a type', 'export const user = JSON.parse("{}")', ['unsafe-any']],
  ['parsed JSON as an argument', 'save(JSON.parse("{}"))', ['unsafe-any']],
  ['parsed JSON as a return value', 'export function f(): User { return JSON.parse("{}") }', ['unsafe-any']],
  ['member of parsed JSON', 'inspect(JSON.parse("{}").a.b)', ['unsafe-any']],
  ['any field in an object', 'export const f = (bag: Bag): User => ({ name: bag.any })', ['unsafe-any']],
  ['element of an any array', 'export const f = (bag: Bag) => { for (const one of bag.list) save(one) }', ['unsafe-any']],
  ['awaited any', 'export const f = async (reply: Reply) => { save(await reply.body()) }', ['unsafe-any']],
  ['type argument', 'export const f = (store: Store) => store.get<User>("a")', ['unchecked-type-argument']],
  ['inferred type argument', 'export const f = async (reply: Reply) => { const user: User = await reply.json(); save(user) }', ['unchecked-type-argument']],

  ['as const', 'export const a = [1, 2] as const', []],
  ['satisfies', 'export const a = { name: "a" } satisfies User', []],
  ['parsed JSON kept unknown', 'const value: unknown = JSON.parse("{}")\ninspect(value)', []],
  ['parsed JSON passed as unknown', 'inspect(JSON.parse("{}"))', []],
  ['unknown type argument', 'export const f = async (reply: Reply, store: Store) => { inspect(await reply.json<unknown>()); inspect(store.get("a")) }', []],
  ['generic tied to its argument', 'save(same({ name: "a" }))', []],
  ['ordinary generic calls', 'export const a = [1].map((n) => String(n)), b = new Map<string, User>(), c = Object.entries({ a: 1 })', []],
  ['dynamic import', "export const { save: later } = await import('./types.ts')", []],
  ['directive inside a string', 'export const a = "// @ts-ignore", b = `\n// eslint-disable\n`', []],
  ['prose about a directive', '// Never write a @ts-ignore comment.', []],
]

let directory: string
let findings: Finding[]

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), 'inferos-escapes-'))
  writeFileSync(join(directory, 'types.ts'), TYPES)
  const files = SAMPLES.map(([, code], index) => {
    const file = join(directory, `sample-${index}.ts`)
    // On one line, so that line numbers below are those of the sample plus one.
    writeFileSync(file, `import { save, inspect, same, type User, type Reply, type Store, type Bag } from './types.ts'; export {}\n${code}\n`)
    return file
  })
  const program = ts.createProgram(files, {
    strict: true, noEmit: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext, allowImportingTsExtensions: true, types: [],
  })
  findings = findEscapes({ root: directory, program, files })
}, 60_000)

afterAll(() => rmSync(directory, { recursive: true, force: true }))

describe('findEscapes', () => {
  it.each(SAMPLES.map(([name, , rules], index) => ({ name, rules, index })))('$name', ({ rules, index }) => {
    const found = findings.filter(({ file }) => file === `sample-${index}.ts`)
    expect(found.map(({ rule }) => rule)).toEqual(rules)
  })

  it('says where the escape is and keeps the line for exceptions', () => {
    const index = SAMPLES.findIndex(([name]) => name === 'declare')
    expect(findings.find(({ file }) => file === `sample-${index}.ts`)).toMatchObject({
      line: 2, code: 'declare const user: User',
    })
  })
})
