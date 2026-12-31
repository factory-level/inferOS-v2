// node inferOS/tooling/import-fences/demo.ts
// Runs the real check on a throwaway repository, once clean and once per kind of violation.
// Exits 0 only if every case ended as expected.
import { EXIT, runCheck } from './check.ts'
import type { Exception } from './exceptions.ts'
import { createFixture } from './fixture.ts'

const REVIEWED: Exception = { file: 'inferOS/domains/old.ts', specifier: '../infra/store.ts', reason: 'Demo of a reviewed exception.' }
const old = { [REVIEWED.file]: "import '../infra/store.ts'\n" }

const cases: { title: string; files: Record<string, string>; exceptions?: Exception[]; expected: number }[] = [
  { title: 'Supported imports', files: {}, expected: EXIT.clean },
  { title: 'Prohibited relative import', files: { 'inferOS/domains/bad.ts': "import '../infra/store.ts'\n" }, expected: EXIT.violation },
  { title: 'Prohibited aliased import', files: { 'inferOS/domains/bad.ts': "import '#infra/store.ts'\n" }, expected: EXIT.violation },
  { title: 'Upstream internals by path', files: { 'inferOS/infra/bad.ts': "import '../../packages/kernel/src/index.ts'\n" }, expected: EXIT.violation },
  { title: 'Reviewed exception', files: old, exceptions: [REVIEWED], expected: EXIT.clean },
  {
    title: 'New violation beside the exception',
    files: { [REVIEWED.file]: "import '../infra/store.ts'\nimport '@gadgets/shared/api'\n" },
    exceptions: [REVIEWED], expected: EXIT.violation,
  },
  {
    title: 'Same import in another file',
    files: { ...old, 'inferOS/domains/new.ts': "import '../infra/store.ts'\n" },
    exceptions: [REVIEWED], expected: EXIT.violation,
  },
]

let unexpected = 0
for (const { title, files, exceptions = [], expected } of cases) {
  const fixture = createFixture()
  try {
    for (const [path, content] of Object.entries(files)) fixture.put(path, content)
    console.log(`\n# ${title}`)
    const code = runCheck(fixture.root, (line) => console.log(line), exceptions)
    console.log(`exit ${code}, expected ${expected}`)
    if (code !== expected) unexpected++
  } finally {
    fixture.remove()
  }
}
console.log(unexpected === 0 ? '\nEvery case ended as expected.' : `\n${unexpected} case(s) did not end as expected.`)
process.exitCode = unexpected === 0 ? 0 : 1
