import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { opened, sceneNames, scenes, type SceneName } from './examples.ts'
import { renderHandoff } from './handoff.ts'
import { assess } from './judge.ts'
import { openLedger, type Appended } from './ledger.ts'

/** Plays one scene into a throwaway file. Each receipt opens the file again, as after a restart. */
function play(name: SceneName) {
  const { shows, records, now, head, status, refused } = scenes[name]
  const folder = mkdtempSync(join(tmpdir(), 'repair-evidence-'))
  try {
    const path = join(folder, 'ledger.sqlite')
    const answers = records.map((record): Appended => {
      const ledger = openLedger(path)
      try { return ledger.append(record, new Date(now)) } finally { ledger.close() }
    })
    const ledger = openLedger(path, { readOnly: true })
    try {
      const stored = ledger.read(opened.caseId)
      const when = { now: new Date(now), head }
      const report = assess(stored, when)
      const answer = answers.at(-1)
      const refusal = answer?.status === 'refused' ? answer.reason : undefined
      const matched = report.status === status && refusal === refused && answers.slice(0, -1).every((item) => item.status === 'recorded')
      return { scene: name, shows, matched, refusal: refusal ?? null, report, thread: renderHandoff(stored, when, 'thread') }
    } finally { ledger.close() }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

export function demonstrate() {
  const played = sceneNames.map(play)
  return { source: 'synthetic', matched: played.every((scene) => scene.matched), scenes: played }
}
