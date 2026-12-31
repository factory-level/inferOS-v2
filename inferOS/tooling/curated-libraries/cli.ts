#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { commitOf, git } from '../git.ts'
import { EXIT } from '../shared/verdict.ts'
import { CATALOG, decide, InvalidRecord, parseCatalog, parseUse } from './policy.ts'

const parse = (text: string): unknown => JSON.parse(text)

function run(args: string[]) {
  const [operation, file] = args
  if (operation === 'validate' && args.length === 1) {
    const entries = parseCatalog(parse(readFileSync(CATALOG, 'utf8')))
    return { result: 'valid', count: entries.length }
  }
  if (operation !== 'check' || !file || args.length !== 2) {
    throw new InvalidRecord('run validate or check <request.json> from the repository root')
  }
  const use = parseUse(parse(readFileSync(file, 'utf8')))
  // A catalog edited in the working tree or committed on a feature branch cannot approve its own request.
  const base = commitOf('.', 'refs/remotes/origin/main')
  if (!base) throw new Error('missing origin/main')
  const catalog = parseCatalog(parse(git('.', ['show', `${base}:${CATALOG}`])))
  return { base, ...decide(catalog, use, Date.now()) }
}

try {
  const verdict = run(process.argv.slice(2))
  console.log(JSON.stringify(verdict))
  process.exitCode = verdict.result === 'match' || verdict.result === 'valid' ? EXIT.clean : EXIT.violation
} catch (error) {
  if (error instanceof InvalidRecord || error instanceof SyntaxError) {
    console.error(JSON.stringify({ result: 'invalid', reason: error instanceof SyntaxError ? 'invalid JSON' : error.message }))
    process.exitCode = EXIT.violation
  } else {
    console.error(JSON.stringify({ result: 'unavailable', reason: 'check input files and the origin/main catalog' }))
    process.exitCode = EXIT.incomplete
  }
}
