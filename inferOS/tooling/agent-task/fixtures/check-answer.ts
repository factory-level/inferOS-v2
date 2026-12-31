// The check of the fixture project: answer.txt has to say "right".
import { readFileSync } from 'node:fs'

const answer = readFileSync('answer.txt', 'utf8').trim()
if (answer !== 'right') {
  console.error(`expected "right", got "${answer}"`)
  process.exitCode = 1
}
