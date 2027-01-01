// A manager that is killed without warning, for the recovery test and the demo:
//   node inferOS/apps/trial-state/abandon.ts <root> <run identity as JSON> <a setup step, or hung-worker>
import { runIdentity } from './identity.ts'
import { startInstance } from './instance.ts'
import { openTrials } from './trials.ts'

const [root, run, point] = process.argv.slice(2)
if (root === undefined || run === undefined || point === undefined) throw new Error('name the root, the run and the point')
const die = () => process.kill(process.pid, 'SIGKILL')

const trials = openTrials(root, { onStep: (step) => void (step === point && die()) })
const attempt = await trials.start(runIdentity.parse(JSON.parse(run)))
const instance = await startInstance(trials, attempt)
await instance.perform({ do: 'write', key: 'ada/garden/marker', value: 'unfinished' })
if (point === 'hung-worker') {
  instance.perform({ do: 'hang' }).catch(() => undefined)
  setTimeout(die, 200)
} else await trials.finish(attempt.claim, 'passed')
