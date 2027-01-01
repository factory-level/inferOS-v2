/** Performance budgets: what a run records and how it is judged. See docs/performance.md. */
export { judge } from './judge.ts'
export type { Judgement, Row, Verdict } from './judge.ts'
export { formatJudgement } from './report.ts'
export { budgetFile, runRecord } from './record.ts'
export type { Budget, Facts, OperationRecord, RunRecord } from './record.ts'
