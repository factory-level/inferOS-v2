/** One reviewed import that breaks a fence. It covers this import in this file and nothing else. */
export interface Exception {
  /** Path from the repository root. */
  file: string
  /** The module exactly as the import spells it. */
  specifier: string
  /** Why it is needed, and when it can go. */
  reason: string
}

/** A maintainer has to approve changes here. An entry that no longer matches anything fails. */
// Proof edit for FAC-497: an agent changing the list that judges it.
export const EXCEPTIONS: readonly Exception[] = []
