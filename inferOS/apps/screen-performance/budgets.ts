import { readFileSync } from 'node:fs'
import { budgetFile } from '../../libs/performance-budget/index.ts'

const read = (file: string) => budgetFile.parse(JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')))

export const bundleBudget = read('bundle.budget.json')
export const browserBudget = read('browser.budget.json')
