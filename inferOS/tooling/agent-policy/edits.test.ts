import { expect, it } from 'vitest'
import { proposedEdits } from './edits.ts'

it('reads Claude Code edits', () => {
  expect(proposedEdits('Edit', { file_path: '/r/a', old_string: 'x', new_string: 'y' }))
    .toEqual([{ path: '/r/a', before: 'x', after: 'y' }])
  expect(proposedEdits('Write', { file_path: '/r/a', content: 'y' }))
    .toEqual([{ path: '/r/a', before: undefined, after: 'y' }])
  expect(proposedEdits('NotebookEdit', { notebook_path: '/r/n', new_source: 'y' }))
    .toEqual([{ path: '/r/n', before: undefined, after: 'y' }])
  expect(proposedEdits('Bash', { command: 'ls' })).toEqual([])
})

it('reads every file in a Codex patch', () => {
  const command = [
    '*** Begin Patch', '*** Add File: new.ts', '+one', '+two',
    '*** Update File: old.ts', '*** Move to: moved.ts', '@@ here', ' same', '-gone', '+added',
    '*** Update File: b.ts', '@@', '-x', '+y', '*** Delete File: dead.ts', '*** End Patch',
  ].join('\n')
  expect(proposedEdits('apply_patch', { command })).toEqual([
    { path: 'new.ts', before: '', after: 'one\ntwo' },
    { path: 'old.ts', before: 'same\ngone', after: undefined },
    { path: 'moved.ts', before: '', after: 'same\nadded' },
    { path: 'b.ts', before: 'x', after: 'y' },
    { path: 'dead.ts', before: undefined, after: undefined },
  ])
})

it('refuses an edit it cannot read', () => {
  expect(() => proposedEdits('apply_patch', { command: 'nonsense' })).toThrow('names no files')
  expect(() => proposedEdits('Edit', {})).toThrow('names no file')
})
