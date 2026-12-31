/** Prints whether a demo step did what it should. A step that did not makes the demo exit 1. */
export function check(what: string, holds: boolean): void {
  console.log(`${holds ? 'ok' : 'WRONG'}: ${what}`)
  if (!holds) process.exitCode = 1
}
