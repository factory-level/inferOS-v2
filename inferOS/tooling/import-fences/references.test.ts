import { expect, it } from 'vitest'
import { findReferences } from './references.ts'

const specifiers = (text: string) => findReferences('a.ts', text).map(({ specifier }) => specifier)

it.each([
  "import 'x'",
  "import { a } from 'x'",
  "import type { A } from 'x'",
  "export { a } from 'x'",
  "export * from 'x'",
  "import a = require('x')",
  "type A = import('x').A",
  "const a = await import('x')",
  'const a = await import(`x`)',
  "const a = require('x')",
  "const a = require.resolve('x')",
  "const a = import.meta.resolve('x')",
  '/// <reference types="x" />',
  "function f() { return () => import('x') }",
])('finds the module in %s', (text) => expect(specifiers(text)).toEqual(['x']))

it('reads a reference path as relative', () => {
  expect(specifiers('/// <reference path="x.d.ts" />')).toEqual(['./x.d.ts'])
})

it('reports a computed module as unknown', () => {
  expect(specifiers('import(name); require(`./${name}`)')).toEqual([undefined, undefined])
})

it('ignores comments, strings and lookalike calls', () => {
  expect(specifiers("// import 'x'\nconst a = \"import 'x'\"\npath.resolve('x')\nexport const b = a")).toEqual([])
})

it('gives the line of the module name', () => {
  expect(findReferences('a.ts', "\nimport {\n  a,\n} from 'x'")).toEqual([{ specifier: 'x', line: 4 }])
})
