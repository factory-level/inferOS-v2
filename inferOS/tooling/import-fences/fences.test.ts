import { describe, expect, it } from 'vitest'
import { judge, placeOf, type Workspace } from './fences.ts'

const workspace: Workspace = {
  upstream: new Map([['@gadgets/shared', ['./api', './icons/*']], ['@gadgets/kernel', []], ['@gadgets/ui', ['.']]]),
  aliases: new Map([['#libs/*', './libs/*'], ['#infra/*', './infra/*'], ['#kernel', '../packages/kernel/src/index.ts'], ['#loop', '#loop']]),
}
const rule = (file: string, specifier: string) => judge(file, specifier, workspace)?.rule

describe('placeOf', () => {
  it.each([
    ['inferOS/libs/a.ts', 'libs'],
    ['inferOS/apps/x/a.ts', 'apps'],
    ['inferOS/tooling/x.ts', 'tooling'],
    ['inferOS/vitest.config.ts', 'tooling'],
    ['inferOS/a.ts', 'unplaced'],
    ['inferOS/other/a.ts', 'unplaced'],
    ['packages/libs/a.ts', 'upstream'],
    ['vite.config.ts', 'upstream'],
  ])('%s is %s', (path, place) => expect(placeOf(path)).toBe(place))
})

describe('judge', () => {
  it.each([
    ['inferOS/domains/a.ts', '../libs/b.ts'],
    ['inferOS/domains/a.ts', '#libs/b.ts'],
    ['inferOS/domains/a.ts', '@inferos/core/libs/b.ts'],
    ['inferOS/domains/a.ts', 'zod'],
    ['inferOS/domains/a.test.ts', 'vitest'],
    ['inferOS/infra/a.ts', '../domains/b.ts'],
    ['inferOS/infra/a.ts', '@gadgets/shared/api'],
    ['inferOS/infra/a.ts', '@gadgets/shared/icons/star'],
    ['inferOS/infra/a.ts', 'cloudflare:workers'],
    ['inferOS/infra/a.ts', 'node:sqlite'],
    ['inferOS/apps/a.ts', '../infra/b.ts'],
    ['inferOS/apps/a.ts', '@gadgets/ui'],
    ['inferOS/tooling/a.ts', '../infra/b.ts'],
    ['inferOS/tooling/a.ts', '@gadgets/scripts/bin-entry'],
    ['inferOS/vite.config.ts', '@gadgets/scripts/vitest-task'],
    ['packages/kernel/src/a.ts', '@/anything'],
    ['packages/kernel/src/a.ts', './b.ts'],
  ])('%s may import %s', (file, specifier) => expect(rule(file, specifier)).toBeUndefined())

  it.each([
    ['inferOS/libs/a.ts', '../domains/b.ts', 'layer-order'],
    ['inferOS/domains/a.ts', '../infra/b.ts', 'layer-order'],
    ['inferOS/domains/a.ts', './../infra/../infra/b.ts?raw', 'layer-order'],
    ['inferOS/domains/a.ts', '#infra/b.ts', 'layer-order'],
    ['inferOS/domains/a.ts', '@inferos/core/infra/b.ts', 'layer-order'],
    ['inferOS/infra/a.ts', '../apps/b.ts', 'layer-order'],
    ['inferOS/apps/a.ts', '../tooling/b.ts', 'layer-order'],
    ['inferOS/domains/a.ts', '../../packages/kernel/src/index.ts', 'upstream-by-path'],
    ['inferOS/infra/a.ts', '../../packages/shared/src/api.ts', 'upstream-by-path'],
    ['inferOS/infra/a.ts', '#kernel', 'upstream-by-path'],
    ['inferOS/infra/a.ts', '../node_modules/zod/index.js', 'package-by-path'],
    ['inferOS/domains/a.ts', '@gadgets/shared/api', 'upstream-outside-adapters'],
    ['inferOS/tooling/a.ts', '@gadgets/shared/api', 'upstream-outside-adapters'],
    ['inferOS/infra/a.ts', '@gadgets/shared/src/api.ts', 'upstream-internals'],
    ['inferOS/infra/a.ts', '@gadgets/kernel/src/index.ts', 'upstream-internals'],
    ['inferOS/infra/a.ts', '@gadgets/scripts/bin-entry', 'upstream-tooling'],
    ['inferOS/domains/a.ts', 'node:fs', 'package-not-allowed'],
    ['inferOS/domains/a.ts', 'fs', 'package-not-allowed'],
    ['inferOS/libs/a.ts', 'cloudflare:workers', 'package-not-allowed'],
    ['inferOS/libs/a.ts', 'vitest', 'package-not-allowed'],
    ['inferOS/libs/a.test.ts', 'node:fs', 'package-not-allowed'],
    ['inferOS/infra/a.ts', 'node:module', 'hidden-import'],
    ['inferOS/infra/a.ts', '@/domains/b', 'unknown-alias'],
    ['inferOS/infra/a.ts', '~/domains/b', 'unknown-alias'],
    ['inferOS/infra/a.ts', '#undeclared', 'unknown-alias'],
    ['inferOS/infra/a.ts', '#loop', 'unknown-alias'],
    ['inferOS/infra/a.ts', '/etc/hosts', 'unknown-alias'],
    ['inferOS/infra/a.ts', 'file:///x.ts', 'unknown-alias'],
    ['inferOS/domains/a.ts', '../%69nfra/b.ts', 'unknown-alias'],
    ['inferOS/domains/a.ts', '../../../outside.ts', 'unknown-alias'],
    ['packages/kernel/src/a.ts', '../../../inferOS/libs/b.ts', 'upstream-to-fork'],
    ['packages/kernel/src/a.ts', '@inferos/core', 'upstream-to-fork'],
  ])('%s may not import %s: %s', (file, specifier, expected) => expect(rule(file, specifier)).toBe(expected))
})
