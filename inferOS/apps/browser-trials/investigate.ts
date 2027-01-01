/** Runs the trials of one case, reduces a failure and says in the terminal what happened. */
import type { ROLES } from '../trial-replay/contract.ts'
import type { Print } from '../workshop-journey/command-line.ts'
import { EXIT } from '../workshop-journey/outcome.ts'
import { saveJson } from '../workshop-journey/report.ts'
import type { CaseInfo, FaultName, TrialCase } from './contract.ts'
import type { Driver } from './driver.ts'
import { reduceTrial, type Proof, type Reduction, type Replay } from './reduce.ts'
import type { Provision } from './session.ts'
import { startTrials, type defaultTrials, type TrialsReport } from './trials.ts'

interface Investigation {
  info: CaseInfo
  surface: TrialCase['surface']
  provision: Provision
  driver: Driver
  fault: FaultName
  trials: ReturnType<typeof defaultTrials>
  workers: number
  /** Cancelled as soon as its first action is recorded, to show that the others carry on. */
  cancel: (typeof ROLES)[number] | undefined
  /** Whose failure is reduced. Any other failure is used if this role saw none. */
  reduce: (typeof ROLES)[number]
  shrinkRuns: () => number
  out: string
  print: Print
}

/** Runs the trials, writes the report and then reduces one failure to a case. */
export async function investigate({ cancel, reduce, shrinkRuns, out, print, ...options }: Investigation): Promise<{ code: number; report: TrialsReport; reduction?: Reduction }> {
  if (options.surface === 'stand-in') print('STAND-IN pages, not a Workshop: this tests the driver only.')
  if (options.fault !== 'none') print(`SIMULATED fault ${options.fault}, planted in the browser: no finding here is about the Workshop.`)
  const run = startTrials({ ...options, onAction: (role) => { if (role === cancel) run.cancel(role) } })
  const report = await run.done
  saveJson(out, 'report.json', report)
  for (const { runId, seed, ending, actions, elapsedMs, isolated } of report.trials) {
    const detail = 'reason' in ending ? `: ${ending.reason}` : ''
    print(`${runId} | seed ${seed} | ${actions.length} actions | ${elapsedMs} ms | ${ending.status}${detail} | ${isolated === null ? 'isolation not checked' : isolated ? 'isolated' : 'CHANGED BY ANOTHER RUN'}`)
  }
  print(`evidence: ${out}`)
  const failed = report.trials.filter(({ ending }) => ending.status === 'failed')
  const trial = failed.find(({ role }) => role === reduce) ?? failed[0]
  if (!trial) {
    const isClean = report.trials.every(({ role, ending, isolated, cleanup }) =>
      (role === cancel ? ending.status === 'cancelled' : ending.status === 'completed') && isolated !== false && cleanup === 'closed')
    print(isClean ? 'no findings' : 'no verdict: a trial did not finish')
    return { code: isClean && options.fault === 'none' ? EXIT.passed : EXIT.incomplete, report }
  }
  const reduction = await reduceTrial({ report, trial, provision: options.provision, driver: options.driver, maxShrinkRuns: shrinkRuns() })
  if (reduction.status === 'frozen') {
    const { case: frozen, digest, replays } = reduction
    saveJson(out, 'case.json', frozen)
    print(`reduced: ${frozen.originalActions.length} steps to ${frozen.actions.length} in ${replays} fresh attempts${frozen.minimal ? '' : ', stopped early'}`)
    print(`frozen as ${frozen.classification}: ${JSON.stringify(frozen.actions)}`)
    print(`  expected ${JSON.stringify(frozen.failure.expected)}, actual ${JSON.stringify(frozen.failure.actual)}`)
    for (const { runId, fault, status, signature } of frozen.runs) print(`  ${runId} | fault ${fault} | ${status} ${signature?.slice(0, 12) ?? ''}`)
    print(`digest, to keep apart from the case: ${digest}`)
  } else {
    saveJson(out, 'unreduced.json', reduction)
    print(`found, but no case: ${reduction.status}`)
    for (const replay of reduction.runs) printReplay(replay, print)
  }
  return { code: EXIT.failed, report, reduction }
}

export function showReplay(source: TrialCase, { verdict, replays }: Proof, print: Print): number {
  for (const replay of replays) printReplay(replay, print)
  const isReproduced = verdict === source.classification
  print(`${isReproduced ? 'reproduced as frozen' : 'NOT REPRODUCED'}: ${verdict}${source.simulatedFault === 'none' ? '' : ', with a simulated fault'}`)
  if (isReproduced) return EXIT.passed
  return verdict === 'unavailable' ? EXIT.incomplete : EXIT.failed
}

export function printReplay({ record: { runId, fault, ending }, status, signature }: Replay, print: Print): void {
  print(`  ${runId} | fault ${fault} | ${status} ${signature?.slice(0, 12) ?? ''}${'reason' in ending ? `: ${ending.reason}` : ''}`)
}
