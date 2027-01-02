import type { Fault, Playwright } from './browser.ts'
import { EXIT } from './outcome.ts'
import { newFolder, reportLines } from './report.ts'
import { runJourneys, type Result } from './run.ts'
import { startStandIn } from './stand-in.ts'

interface Case { name: string; fault?: Fault; strayRequest?: boolean; asExpected(result: Result): boolean }

const CASES: Case[] = [
  { name: 'healthy', asExpected: ({ status, writes }) => status === 'passed' && writes === 1 },
  { name: 'planted fault', fault: 'accept-unbound', asExpected: ({ faultNoticed }) => faultNoticed === true },
  { name: 'stray request', strayRequest: true, asExpected: ({ status, blockedOrigins }) => status === 'failed' && blockedOrigins.length === 1 },
]

/** Proves the driver in Chromium against stand-ins: a healthy run passes, and two bad ones fail. */
export async function selfCheck(playwright: () => Promise<Playwright>, print: (line: string) => void): Promise<number> {
  const verdicts = await Promise.all(CASES.map(async (example) => {
    const { result, out } = await against(example, playwright)
    print([`self-check, ${example.name}:`, ...reportLines(result, out), ''].join('\n'))
    if (result.status === 'incomplete') return EXIT.incomplete
    return example.asExpected(result) && result.secondInstance === 'unchanged' ? EXIT.passed : EXIT.failed
  }))
  const code = Math.max(...verdicts)
  print(`self-check ${code === EXIT.passed ? 'passed' : 'did NOT pass'}: it tests the driver, not the Workshop`)
  return code
}

async function against({ fault, strayRequest = false }: Case, playwright: () => Promise<Playwright>) {
  const [target, second] = await Promise.all([startStandIn({ strayRequest }), startStandIn()])
  const out = newFolder()
  try {
    const { manifest, password, observer } = target
    return { out, result: await runJourneys({ manifest, password, observer, fault, out, playwright, control: second.observer, surface: 'stand-in', timeout: 8_000 }) }
  } finally {
    await Promise.all([target.close(), second.close()])
  }
}
