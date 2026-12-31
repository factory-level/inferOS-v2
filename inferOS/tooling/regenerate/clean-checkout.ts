// node inferOS/tooling/regenerate/clean-checkout.ts [--known-bad]
// Exports the last commit, deletes its rendered files, regenerates them, and checks that nothing
// else changed. Then runs the draft form's own tests there. Borrows the installed packages.
// Recorded model output is kept, because only its model could write it again.
// --known-bad first hand-edits a rendered file in the export, which regenerating must not keep.
// Exits 0 for a pass, 1 for a violation, 2 when it could not run.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderedFiles } from './outputs.ts'
import { FORM } from './fixture.ts'

const REPOSITORY = join(import.meta.dirname, '../../..')

function run(command: string, args: string[], cwd: string): number {
  const { status, error } = spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (error) throw error
  if (status === null) throw new Error(`${command} was stopped`)
  return status
}

function hashFiles(root: string): Map<string, string> {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  return new Map(files.map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return [path.slice(root.length + 1), createHash('sha256').update(readFileSync(path)).digest('hex')]
  }))
}

function main(base: string, knownBad: boolean): number {
  const packages = join(REPOSITORY, 'inferOS/node_modules')
  if (!existsSync(packages)) throw new Error('install dependencies first')
  const checkout = join(base, 'checkout')
  const archive = join(base, 'checkout.tar')
  mkdirSync(checkout)
  if (run('git', ['archive', '-o', archive, 'HEAD', 'inferOS', 'tsconfig.json'], REPOSITORY) !== 0
    || run('tar', ['-xf', archive, '-C', checkout], base) !== 0) throw new Error('could not export the last commit')

  const root = join(checkout, 'inferOS')
  const rendered = renderedFiles(root)
  if (knownBad) {
    for (const file of rendered) appendFileSync(join(root, file), '// a fix made by hand\n')
    console.log(`Hand-edited ${rendered.join(', ')}`)
  }
  const before = hashFiles(root)
  for (const file of rendered) rmSync(join(root, file))
  console.log(`Deleted ${rendered.join(', ')}`)

  symlinkSync(packages, join(root, 'node_modules'))
  const regenerated = run(process.execPath, [join(root, 'tooling/regenerate/cli.ts')], checkout)
  if (regenerated !== 0) return regenerated

  const after = hashFiles(root)
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((file) => before.get(file) !== after.get(file))
  for (const file of changed) console.error(`${file} changed when it was regenerated`)
  console.log(`${before.size} files compared, ${changed.length} differ`)
  if (changed.length > 0) return 1

  return run(process.execPath, [join(packages, 'vitest/vitest.mjs'), 'run', FORM], root) === 0 ? 0 : 1
}

const args = process.argv.slice(2)
const base = mkdtempSync(join(tmpdir(), 'clean-checkout-'))
try {
  if (args.some((arg) => arg !== '--known-bad')) throw new Error('the only option is --known-bad')
  process.exitCode = main(base, args.length > 0)
} catch (error) {
  console.error('Could not run:', error instanceof Error ? error.message : error)
  process.exitCode = 2
} finally {
  rmSync(base, { recursive: true, force: true })
}
