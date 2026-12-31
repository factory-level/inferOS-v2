/** What the exit code of a check says. Anything but `clean` must block. */
export const EXIT = { clean: 0, violation: 1, incomplete: 2 } as const

/**
 * Runs a law's check, prints its verdict and returns the exit code. A check that throws has not
 * reached a verdict, so it is `incomplete`, never clean.
 */
export function reportVerdict(
  law: string, print: (line: string) => void, check: () => { checked: number; violations: string[] },
): number {
  try {
    const { checked, violations } = check()
    violations.forEach((line) => print(line))
    print(violations.length === 0
      ? `${law}: passed, ${checked} files checked`
      : `${law}: failed, ${violations.length} violation(s) in ${checked} files`)
    return violations.length === 0 ? EXIT.clean : EXIT.violation
  } catch (error) {
    print(`${law}: incomplete, ${error instanceof Error ? error.message : String(error)}`)
    return EXIT.incomplete
  }
}
