import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createTemporaryFolder, type TemporaryFolder } from '../shared/files.ts'
import { NAMESPACE } from './signature.ts'

/** Throwaway keys in a temporary folder. Nothing here touches a real key or an SSH agent. */
export interface Signers extends TemporaryFolder {
  publicKey(name: string): string
  /** The line that registers a key. */
  registration(name: string): string
  sign(text: string, name: string, namespace?: string): string
}

/** Makes one key for each name. A name with a passphrase gives a key that can't sign unattended. */
export function createSigners(passphrases: Readonly<Record<string, string>>): Signers {
  const folder = createTemporaryFolder('inferos-signers-')
  const at = (name: string) => join(folder.root, name)
  const keygen = (...args: string[]) => {
    const { status, stderr } = spawnSync('ssh-keygen', args, {
      encoding: 'utf8', stdio: 'pipe', env: { PATH: process.env['PATH'], SSH_ASKPASS_REQUIRE: 'never' },
    })
    if (status !== 0) throw new Error(stderr)
  }
  for (const [name, phrase] of Object.entries(passphrases)) keygen('-q', '-t', 'ed25519', '-N', phrase, '-C', name, '-f', at(name))
  const publicKey = (name: string) => readFileSync(at(`${name}.pub`), 'utf8').trim()
  return {
    ...folder,
    publicKey,
    registration: (name) => `maintainer namespaces="${NAMESPACE}" ${publicKey(name)}\n`,
    sign(text, name, namespace = NAMESPACE) {
      folder.put('message', text)
      rmSync(at('message.sig'), { force: true })
      keygen('-Y', 'sign', '-q', '-f', at(name), '-n', namespace, at('message'))
      return readFileSync(at('message.sig'), 'utf8')
    },
  }
}
