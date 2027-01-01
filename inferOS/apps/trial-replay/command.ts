/** The commands, without the process. A browser driver can be passed in here in place of the simulated one. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { Manifest, TrialCase, TrialDriver } from './contract.ts'
import { exampleManifest } from './example.ts'
import { compareCase, objectionsTo, openCase, reduceTrial, replayCase, type Proof, type Reduction } from './reduce.ts'
import { BUILDS, createSimulatedDriver, simulatedBuilds } from './simulated.ts'
import { startTrials, type TrialResult, type TrialsReport } from './trials.ts'

export const EXIT = { pass: 0, failed: 1, incomplete: 2 } as const

type Print = (line: string) => void

/** Returns the exit code. Throws when it could not run. */
export async function runCommand(args: string[], print: Print, driver?: TrialDriver): Promise<number> {
  const { positionals: [command, path, ...extra], values } = parseArgs({
    args, allowPositionals: true, options: { out: { type: 'string' }, digest: { type: 'string' } },
  })
  if (command === 'demo' && path === undefined && values.digest === undefined) return demonstrate(print, values.out)
  if (command === 'replay' && path !== undefined && extra.length === 0 && values.digest !== undefined && values.out === undefined) {
    const source: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return replay(openCase(source, values.digest), print, driver)
  }
  throw new Error('use `demo [--out <new folder>]` or `replay <case> --digest <digest>`')
}

async function replay(source: TrialCase, print: Print, given?: TrialDriver): Promise<number> {
  // A simulation cannot stand in for the browser that the case was recorded in.
  if (!given && source.client.kind !== 'simulated') throw new Error('this case needs the Chromium driver it was recorded with')
  const proof = await replayCase(source, { driver: given ?? createSimulatedDriver(simulatedBuilds) })
  printProof(proof, print)
  const isReproduced = proof.status === source.classification
  print(`${isReproduced ? 'PASS  reproduced as frozen' : 'NOT REPRODUCED'}: ${proof.status}`)
  if (proof.status === 'unavailable') return EXIT.incomplete
  return isReproduced ? EXIT.pass : EXIT.failed
}

function printProof({ replays }: Proof, print: Print): void {
  for (const { record: { runId, identity, ending }, status, signature } of replays) {
    const client = identity?.client.kind ?? 'no session'
    const revision = identity?.build.revision.slice(0, 8) ?? 'unknown'
    print(`      ${runId} | ${client} | revision ${revision} | ${status}${signature ? ` ${signature.slice(0, 12)}` : ''}`)
    if (ending.status === 'failed') {
      const { expected, visible, persisted } = ending.failure
      print(`        expected ${JSON.stringify(expected)}, shown ${JSON.stringify(visible)}, stored ${JSON.stringify(persisted)}`)
    }
  }
}

const trialOf = (report: TrialsReport, role: TrialResult['role']): TrialResult => {
  const found = report.trials.find((trial) => trial.role === role)
  if (!found) throw new Error(`there is no ${role} trial`)
  return found
}

/** What a trial saw and did, without times or session names. */
const behaviour = ({ ending, actions }: TrialResult) =>
  JSON.stringify([ending, actions.map(({ action, outcome }) => [action, outcome])])

/** One directed trial on its own, then the reducer. */
async function reduceDirected(changes: Partial<Manifest>): Promise<Reduction> {
  const driver = createSimulatedDriver(simulatedBuilds)
  const manifest = { ...exampleManifest, ...changes, trials: exampleManifest.trials.filter(({ role }) => role === 'directed') }
  const report = await startTrials(manifest, driver).done
  return reduceTrial({ manifest, trial: trialOf(report, 'directed'), driver })
}

async function demonstrate(print: Print, out?: string): Promise<number> {
  let missed = 0
  const step = (name: string, isExpected: boolean, detail: string) => {
    if (!isExpected) missed += 1
    print(`${isExpected ? 'ok  ' : 'MISS'}  ${name}: ${detail}`)
  }
  const driver = createSimulatedDriver(simulatedBuilds)
  const manifest = exampleManifest
  print('SIMULATED. In-memory driver, made-up builds and text. No browser ran, so this is no browser proof.')

  const report = await startTrials(manifest, driver).done
  print(`${report.caseId} | ${report.linearId} | thread ${report.slackThread} | ${manifest.limits.workers} workers`)
  for (const { runId, seed, ending, actions, elapsedMs } of report.trials) {
    print(`      ${runId} | seed ${seed} | ${actions.length} actions | ${elapsedMs} ms | ${ending.status}`)
  }
  const [finding] = report.findings
  if (!finding) throw new Error('no trial found the fault')
  const seenIn = finding.evidence.map(({ runId }) => runId)
  step('five roles, one finding', report.coverage.rolesMissing.length === 0 && report.findings.length === 1 && finding.matchesReport,
    `seen in ${seenIn.join(' and ')}, unconfirmed so far`)

  const healthy = await startTrials({ ...manifest, candidate: manifest.base }, driver).done
  step('known-good build', healthy.trials.every(({ ending }) => ending.status === 'completed'),
    `${healthy.findings.length} findings in the same five roles`)

  const cancelled = startTrials(manifest, driver)
  cancelled.cancel(trialOf(report, 'recovery').runId)
  const after = await cancelled.done
  const others = after.trials.filter(({ role }) => role !== 'recovery')
  step('one trial cancelled', trialOf(after, 'recovery').ending.status === 'cancelled'
    && others.every((trial) => behaviour(trial) === behaviour(trialOf(report, trial.role))),
  `the other ${others.length} did exactly the same as before`)

  const explorer = trialOf(report, 'explorer')
  const reduction = await reduceTrial({ manifest, trial: explorer, driver, alsoSeenIn: seenIn })
  if (reduction.status !== 'frozen') throw new Error(`the failure could not be reduced: ${reduction.status}`)
  const { case: frozen, digest } = reduction
  step('reduced', frozen.classification === 'regression' && frozen.minimal && frozen.actions.length < explorer.actions.length,
    `${explorer.actions.length} steps to ${frozen.actions.length} in ${reduction.replays} fresh replays`)
  for (const action of frozen.actions) print(`        ${JSON.stringify(action)}`)
  const again = await replayCase(frozen, { driver })
  step('replayed from fresh state', again.status === 'regression', 'the candidate failed twice alike and the base passed')
  printProof(again, print)

  const intermittent = await reduceDirected({ candidate: BUILDS.intermittent })
  step('fault that comes and goes', intermittent.status === 'intermittent', `${intermittent.status}, no case`)
  const inherited = await reduceDirected({ base: BUILDS.alreadyBroken })
  step('base that already fails', inherited.status === 'frozen' && inherited.case.classification === 'failing_base', 'not called a regression')

  const rebuilt = simulatedBuilds.map((build) => ({ ...build, fingerprint: BUILDS.repaired.fingerprint }))
  const mismatch = await replayCase(frozen, { driver: createSimulatedDriver(rebuilt) })
  step('another build under the same revision', mismatch.status === 'unavailable' && mismatch.reason === 'mismatch', 'refused before the first action')

  const result = await compareCase(frozen, BUILDS.repaired, { driver })
  const judge = (source: TrialCase, repaired = BUILDS.repaired, seen = new Set<string>()) =>
    objectionsTo(result, { source, digest, repaired, seen })
  step('repaired build', judge(frozen).length === 0, `comparison ${result.status}`)
  const edited = { ...frozen, failure: { ...frozen.failure, expected: frozen.failure.persisted } }
  const refusals = [judge(edited), judge(frozen, BUILDS.base), judge(frozen, BUILDS.repaired, new Set([result.runId]))]
  step('bad evidence refused', JSON.stringify(refusals) === '[["changed_case"],["unrelated_revision"],["stale_result"]]', refusals.flat().join(', '))

  if (out !== undefined) {
    // Fails if it exists, so nothing is overwritten.
    mkdirSync(out)
    const file = join(out, 'case.json')
    writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
    writeFileSync(file, `${JSON.stringify(frozen, null, 2)}\n`)
    print(`Replay with: node inferOS/apps/trial-replay/cli.ts replay ${file} --digest ${digest}`)
  }
  print(missed === 0 ? 'trial-replay: every simulated step went as expected' : `trial-replay: ${missed} steps did not go as expected`)
  return missed === 0 ? EXIT.pass : EXIT.failed
}
