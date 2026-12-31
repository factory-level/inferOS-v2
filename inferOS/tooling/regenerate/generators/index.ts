import { formFields } from './form-fields.ts'

export interface Generator {
  /** Raise this when the template changes what it writes, and in the manifests that use it. */
  revision: number
  /** The template's path from the repository root. */
  template: string
  /** Returns the whole output file. Throws if the spec is not valid. Must not read anything else. */
  render(specText: string, specName: string): string
}

export const generators: ReadonlyMap<string, Generator> = new Map([['form-fields', formFields]])
