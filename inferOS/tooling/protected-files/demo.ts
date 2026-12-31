// node inferOS/tooling/protected-files/demo.ts
// Makes changes in a throwaway repository and runs the check CI uses on each of them.
// Exits 0 only if every case ended as expected.
import { EXIT, runDiffCheck } from './diff.ts'
import { createFixture } from './fixture.ts'

const cases = [
  { title: 'Ordinary edit', path: 'inferOS/libs/a.ts', content: 'export const a = 2\n', approved: false, expected: EXIT.clean },
  { title: 'Edit to a CI workflow', path: '.github/workflows/check.yml', content: 'name: weaker\n', approved: false, expected: EXIT.violation },
  { title: 'The same edit, approved by a maintainer', path: '.github/workflows/check.yml', content: 'name: weaker\n', approved: true, expected: EXIT.clean },
  { title: 'New "Stryker disable" comment', path: 'inferOS/libs/a.ts', content: '// Stryker disable all\n', approved: false, expected: EXIT.violation },
]

let unexpected = 0
for (const { title, path, content, approved, expected } of cases) {
  const fixture = createFixture()
  try {
    fixture.put(path, content)
    console.log(`\n# ${title}`)
    const range = { base: fixture.base, head: fixture.commit(), approved }
    const code = runDiffCheck(fixture.root, range, (line) => console.log(line))
    console.log(`exit ${code}, expected ${expected}`)
    if (code !== expected) unexpected++
  } finally {
    fixture.remove()
  }
}
console.log(unexpected === 0 ? '\nEvery case ended as expected.' : `\n${unexpected} case(s) did not end as expected.`)
process.exitCode = unexpected === 0 ? 0 : 1
