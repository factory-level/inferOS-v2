import { readFileSync } from 'node:fs'
import { startRecord } from '../../infra/performance/machine.ts'
import { simulatedMeter, systemMeter } from '../../infra/performance/meter.ts'
import { budgetFile, type RunRecord } from '../../libs/performance-budget/index.ts'
import type { CandidateName } from './candidates.ts'
import { measureDrafts, PROFILES, WORKLOAD, type Measurement } from './workload.ts'

export const budget = budgetFile.parse(JSON.parse(readFileSync(new URL('budget.json', import.meta.url), 'utf8')))

export type ProfileName = keyof typeof PROFILES

export interface Request {
  profile: ProfileName
  candidate?: CandidateName
  /** The person who starts the run says that nothing else uses the machine. */
  isolated?: boolean
  trigger: string
  command: string
}

export async function runDrafts(
  { profile, candidate = 'current', isolated = false, trigger, command }: Request,
): Promise<{ run: RunRecord; traces: Measurement['traces'] }> {
  if (profile === 'timings' && !isolated) {
    throw new Error('the timings profile writes for minutes: run it on an isolated machine and say so with --isolated')
  }
  const settings = PROFILES[profile]
  const simulated = profile === 'simulated'
  const finish = startRecord(isolated && profile === 'timings')
  const { operations, reason, traces } = await measureDrafts({
    settings, meter: simulated ? simulatedMeter() : systemMeter(), candidate,
  })
  const evidence = simulated ? 'simulated' : 'measured'
  return { run: finish({ evidence, reason, owner: budget.owner, trigger, command, workload: { ...WORKLOAD, settings }, operations }), traces }
}
