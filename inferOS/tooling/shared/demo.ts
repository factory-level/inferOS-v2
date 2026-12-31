// What the demos print. Only Node built-ins: some demos run before an install.

let missed = 0

/** Starts a step of a demo. */
export function title(text: string): void {
  console.log(`\n# ${text}`)
}

/** Prints whether a step did what it should. A step that did not makes the demo exit 1. */
export function check(what: string, holds: boolean): void {
  console.log(`${holds ? 'ok' : 'NOT OK'}: ${what}`)
  if (holds) return
  missed++
  process.exitCode = 1
}

/** How many steps did not do what they should. */
export const missedChecks = (): number => missed
