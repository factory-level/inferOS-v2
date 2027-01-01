import type { Playwright } from '../workshop-journey/browser.ts'
import type { Print } from '../workshop-journey/command-line.ts'
import { EXIT } from '../workshop-journey/outcome.ts'
import { newFolder } from '../workshop-journey/report.ts'
import { startStandIn } from '../workshop-journey/stand-in.ts'
import { workshopDriver } from './driver.ts'
import { investigate, showReplay } from './investigate.ts'
import { replayCase } from './reduce.ts'
import type { Provision } from './session.ts'
import { defaultTrials } from './trials.ts'

/** Proves the driver, the trials and the reducer in Chromium against small stand-in pages. */
export async function selfCheck(playwright: () => Promise<Playwright>, print: Print): Promise<number> {
  const driver = workshopDriver(playwright, { timeout: 8_000, settle: 1_500 })
  const provision: Provision = async () => {
    const { close, ...attempt } = await startStandIn()
    return { ...attempt, release: close }
  }
  const info = { caseId: 'self-check', linearId: 'FAC-569', slackThread: null, agentUnderTest: null }
  const common = { info, surface: 'stand-in', provision, driver, workers: 3, reduce: 'explorer', shrinkRuns: () => 20, print } as const
  const healthy = await investigate({ ...common, fault: 'none', trials: defaultTrials(), cancel: undefined, out: newFolder() })
  const faulty = await investigate({ ...common, fault: 'accept-unbound', trials: defaultTrials(), cancel: 'recovery', out: newFolder() })
  const checks: [string, boolean][] = [
    ['healthy pages give no finding', healthy.code === EXIT.passed],
    ['one trial is cancelled and the others are not', faulty.report.trials.every(({ role, ending }) => (ending.status === 'cancelled') === (role === 'recovery'))],
    ['no trial changes another', faulty.report.trials.every(({ isolated }) => isolated === true)],
    ['a failure is reduced to edit, accept, reload',
      faulty.reduction?.status === 'frozen' && faulty.reduction.case.actions.map(({ kind }) => kind).join() === 'edit,accept,reload'],
  ]
  if (faulty.reduction?.status === 'frozen') {
    checks.push(['the case replays', showReplay(faulty.reduction.case, await replayCase(faulty.reduction.case, { provision, driver }), print) === EXIT.passed])
  }
  for (const [name, holds] of checks) print(`${holds ? 'ok  ' : 'MISS'} ${name}`)
  const passed = checks.every(([, holds]) => holds)
  print(`self-check ${passed ? 'passed' : 'did NOT pass'}: it tests the driver, not the Workshop`)
  return passed ? EXIT.passed : EXIT.failed
}
