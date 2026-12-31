import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Finding } from './escapes.ts'

const upstreamPin = z.object({ commit: z.string().regex(/^[0-9a-f]{40}$/) })

const COMPILER_SETTINGS = ['tsconfig.json', ':(glob)packages/**/tsconfig*.json', ':(glob)scripts/**/tsconfig*.json']

/**
 * Reports upstream compiler settings that differ from the pinned upstream commit, uncommitted edits
 * included. Throws if git cannot compare, as in a shallow clone without that commit.
 */
export function changedUpstreamSettings(root: string): Finding[] {
  const { commit } = upstreamPin.parse(JSON.parse(readFileSync(join(root, 'inferOS/upstream.json'), 'utf8')))
  const changed = execFileSync('git', ['diff', '--name-only', '--no-renames', commit, '--', ...COMPILER_SETTINGS], {
    cwd: root, encoding: 'utf8', stdio: 'pipe',
  })
  return changed.split('\n').filter(Boolean).map((file) => ({
    file, line: 1, rule: 'upstream-settings', code: file,
    message: 'differs from the pinned upstream commit; put fork settings in inferOS/tsconfig.json',
  }))
}
