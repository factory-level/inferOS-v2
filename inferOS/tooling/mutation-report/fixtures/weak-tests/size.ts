/** Whether an upload is small enough. 100 is allowed. */
export function fits(size: number): boolean {
  return size <= 100
}

/** The name of a field, given its path. */
export function fieldName(path: [string]): string {
  // Stryker disable next-line StringLiteral: equivalent: the path has one part, so nothing is joined.
  return path.join('.')
}
