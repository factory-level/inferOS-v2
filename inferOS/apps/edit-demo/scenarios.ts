import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compareStageTimes, compareWithBudget, type Sample, summarize } from '../../libs/feedback-timing/feedback-timing.ts'
import type { Fixture } from './fixture.ts'
import { SAMPLE, sampleFiles, slowFile, titleFile } from './sample.ts'

type Expectations = Record<string, boolean>

/** Runs the handed-over command as an agent would. */
function reproduce(fixture: Fixture, stage: string) {
  const { exitCode, milliseconds, output } = fixture.node('inferOS/tooling/verify/cli.ts', 'stage', stage, '--base', fixture.base)
  return { stage, exitCode, milliseconds, output }
}

/** One wrong value in one file, then its correction. */
function oneFile(fixture: Fixture) {
  const broken = fixture.check(() => fixture.write(titleFile('Weekly plan', "'sixty'")))
  const { output, ...reproduced } = reproduce(fixture, 'types')
  const corrected = fixture.check(() => fixture.write(titleFile('Weekly plan', '80')))
  const [first] = broken.result.handoff
  const expectations: Expectations = {
    'the wrong type blocks': broken.result.exitCode === 1 && first?.stage === 'types',
    'the handoff names the line': first?.location === `${SAMPLE}/title.ts:3`,
    'its command shows the same failure': reproduced.exitCode === 1 && output.includes(`${SAMPLE}/title.ts:3`),
    'the correction passes': corrected.result.exitCode === 0,
  }
  return { steps: { broken: broken.result, reproduced, corrected: corrected.result }, expectations }
}

/** A rename that misses three files, then the finished rename. */
function refactor(fixture: Fixture) {
  const partial = fixture.check(() => fixture.write(titleFile('Weekly plan', '60', 'heading')))
  const finished = fixture.check(() => fixture.write(sampleFiles('Weekly plan', 'heading')))
  const observed = partial.result.handoff.flatMap((each) => each.observed).join('\n')
  const expectations: Expectations = {
    'the unfinished rename blocks': partial.result.exitCode === 1,
    'every missed file is named': ['display', 'edit', 'export'].every((name) => observed.includes(`${SAMPLE}/${name}.ts:`)),
    'the finished rename passes': finished.result.exitCode === 0,
  }
  return { steps: { partial: partial.result, finished: finished.result }, expectations }
}

/**
 * Valid code that slows the compiler. The stage still passes, so only the timing tells. It runs alone, and
 * runs with and without the slow code take turns, so that other work on the machine slows both alike.
 */
function slow(fixture: Fixture) {
  const before: Sample[] = []
  const planted: Sample[] = []
  for (let round = 0; round < 3; round++) {
    for (const samples of [before, planted]) {
      if (samples === planted) fixture.write(slowFile)
      else fixture.remove(slowFile)
      const { exitCode, milliseconds } = reproduce(fixture, 'types')
      samples.push({ milliseconds, answered: exitCode === 0 })
    }
  }
  const medians = [before, planted].map((samples) => new Map([['types', summarize(samples).median ?? 0]]))
  const [without = new Map<string, number>(), withSlow = new Map<string, number>()] = medians
  const change = compareStageTimes(without, withSlow, { factor: 1.5, milliseconds: 1000 })
  const expectations: Expectations = {
    'every run passes': [...before, ...planted].every(({ answered }) => answered),
    'types is reported as slower': change.slower.some(({ stage }) => stage === 'types'),
  }
  return {
    stage: 'types',
    milliseconds: { without: before.map((each) => each.milliseconds), planted: planted.map((each) => each.milliseconds) },
    advisory: change, expectations,
  }
}

/** A lost permission check. It compiles, so the fast stages pass it and a full-only stage must not. */
function regression(fixture: Fixture) {
  const path = 'inferOS/domains/drafts/save.ts'
  const original = readFileSync(join(fixture.root, path), 'utf8')
  const guard = "      if (!maySave(parsed.data.draftId)) return { ok: false, error: { code: 'denied' } }\n"
  if (!original.includes(guard)) throw new Error(`${path} no longer has the expected permission check`)
  const plan = fixture.node('inferOS/tooling/verify/cli.ts', 'list').output.trim().split('\n').map((line) => line.split(/\s+/))
  const fast = plan.filter(([, set]) => set === 'fast').map(([id]) => id)
  const fullOnly = plan.filter(([, set]) => set === 'full').map(([id]) => id)
  const edited = fixture.check(() => fixture.write({ [path]: original.replace(guard, '') }))
  const caught = reproduce(fixture, 'acceptance')
  fixture.write({ [path]: original })
  const restored = reproduce(fixture, 'acceptance')
  const ran = edited.report.stages.map(({ id }) => id)
  const failures = caught.output.split('\n').filter((line) => line.startsWith('FAIL'))
  const expectations: Expectations = {
    'the edit ran exactly the fast stages': ran.join() === fast.join(),
    'the fast stages pass it': edited.result.exitCode === 0,
    'acceptance is in the full plan only': fullOnly.includes('acceptance'),
    'acceptance fails on DRAFT-004': caught.exitCode === 1 && failures.some((line) => line.includes('DRAFT-004')),
    'acceptance passes once restored': restored.exitCode === 0,
  }
  return {
    plan: { fast, fullOnly },
    steps: {
      edited: edited.result,
      acceptance: { exitCode: caught.exitCode, milliseconds: caught.milliseconds, failures },
      restored: { exitCode: restored.exitCode, milliseconds: restored.milliseconds },
    },
    expectations,
  }
}

/** The compiler is missing. That says nothing about the code. */
function unavailable(fixture: Fixture) {
  const missing = fixture.check(() => fixture.removeCompiler())
  const handoff = missing.result.handoff.find(({ stage }) => stage === 'types')
  const expectations: Expectations = {
    'there is no verdict': missing.result.exitCode === 2 && missing.result.verdict === 'incomplete',
    'types is the stage without one': handoff?.verdict === 'incomplete',
    'it uses up no attempt': handoff?.countsAsAttempt === false,
  }
  return { steps: { missing: missing.result }, expectations }
}

export const scenarios = { 'one-file': oneFile, refactor, slow, regression, unavailable }

const EDITS = {
  'one-file': (round: number) => titleFile(`Plan ${round}`),
  refactor: (round: number) => sampleFiles(`Plan ${round}`, `heading${round}`),
}

/** Repeats an edit. Each round checks new content, then the same content again. */
export function measure(fixture: Fixture, scenario: keyof typeof EDITS, rounds: number) {
  const runs = Array.from({ length: rounds }, (_each, index) => {
    fixture.write(sampleFiles('Weekly plan'))
    const files = EDITS[scenario](index + 1)
    return [fixture.check(() => fixture.write(files)), fixture.check(() => fixture.write(files))]
  }).flat().map(({ result }) => result)
  const series = (['miss', 'warm'] as const).map((state) => {
    const matching = runs.filter(({ timing }) => timing.duplicateIndex === state)
    const summary = summarize(matching.map(({ timing, verdict }) =>
      ({ milliseconds: timing.waitMs, answered: verdict !== 'incomplete' })))
    return {
      duplicateIndex: state, ...summary, p95: summary.p95 ?? 'needs 20 answers',
      // The limits proposed in docs/feedback-evidence.md. Nobody has agreed to them.
      comparison: compareWithBudget(summary, { median: 15_000, p95: 25_000, agreed: false }),
    }
  })
  const expectations: Expectations = {
    'every run passes': runs.every(({ verdict }) => verdict === 'passed'),
    'new and repeated content are told apart': series.every(({ samples }) => samples === rounds),
  }
  return { scenario, rounds, series, waits: runs.map(({ timing }) => timing), expectations }
}
