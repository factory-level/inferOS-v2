#!/usr/bin/env node
// Installs the pinned Gitleaks into the user's cache:
//   node inferOS/tooling/verify/gitleaks.ts
// Exits 0 when it is installed, 2 when it could not be.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const VERSION = '8.30.1'

/** SHA-256 of each release archive, from the release's checksums file. */
const CHECKSUMS: Record<string, string> = {
  darwin_arm64: 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
  darwin_x64: 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709',
  linux_arm64: 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080',
  linux_x64: '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
}

const cacheFolder = () =>
  join(process.env['XDG_CACHE_HOME'] || join(homedir(), '.cache'), 'inferos', 'gitleaks', VERSION)

/** The installed program. Throws, saying how to install it, when it is missing. */
export function gitleaksPath(): string {
  const path = process.env['INFEROS_GITLEAKS'] || join(cacheFolder(), 'gitleaks')
  if (!existsSync(path)) {
    throw new Error('Gitleaks is not installed; run node inferOS/tooling/verify/gitleaks.ts')
  }
  return path
}

/** Throws unless `archive` is the file we reviewed. */
export function verifyArchive(archive: Uint8Array, platform: string): void {
  const expected = CHECKSUMS[platform]
  if (expected === undefined) throw new Error(`no pinned Gitleaks for ${platform}`)
  if (createHash('sha256').update(archive).digest('hex') !== expected) {
    throw new Error(`the Gitleaks download for ${platform} does not match its pinned checksum`)
  }
}

async function install(): Promise<void> {
  const folder = cacheFolder()
  if (existsSync(join(folder, 'gitleaks'))) return
  const platform = `${process.platform}_${process.arch}`
  const name = `gitleaks_${VERSION}_${platform}.tar.gz`
  const response = await fetch(`https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/${name}`)
  if (!response.ok) throw new Error(`the Gitleaks download answered ${response.status}`)
  const archive = new Uint8Array(await response.arrayBuffer())
  verifyArchive(archive, platform)
  mkdirSync(folder, { recursive: true })
  // Unpacked beside its final place and then renamed, so a half-written program is never used.
  const scratch = mkdtempSync(join(folder, 'download-'))
  try {
    writeFileSync(join(scratch, name), archive)
    execFileSync('tar', ['-xzf', name, 'gitleaks'], { cwd: scratch, stdio: 'pipe' })
    renameSync(join(scratch, 'gitleaks'), join(folder, 'gitleaks'))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  try {
    await install()
    console.log(`Gitleaks ${VERSION} is installed.`)
  } catch (error) {
    console.error('Gitleaks: could not install.', error instanceof Error ? error.message : error)
    process.exitCode = 2
  }
}
