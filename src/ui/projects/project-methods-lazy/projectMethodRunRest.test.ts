import { expect, it } from 'vitest';
import { projectMethodRunRestIds, type ProjectMethodRunRestInput } from './projectMethodRunRest';

const base: ProjectMethodRunRestInput = { terminal: true, stopped: true, resumable: false, allowRerun: true, staleLook: false, checkingLook: false,
  unfinishedRefIds: ['a', 'gone', 'b', 'a'], inProject: id => id !== 'gone' };

it('returns the unfinished photos still in the project, once each, in run order', () => {
  expect(projectMethodRunRestIds(base)).toEqual(['a', 'b']);
});

it.each<[string, Partial<ProjectMethodRunRestInput>]>([
  ['a run still going', { terminal: false }],
  ['a run that finished', { stopped: false }],
  ['a run Resume is offered for', { resumable: true }],
  ['a paused run (not allowed to rerun)', { allowRerun: false }],
  ['a stale Look', { staleLook: true }],
  ['a Look still being checked', { checkingLook: true }],
  ['nothing left in the project', { unfinishedRefIds: ['gone'] }],
  ['no unfinished rows', { unfinishedRefIds: [] }],
])('offers nothing for %s', (_name, change) => {
  expect(projectMethodRunRestIds({ ...base, ...change })).toEqual([]);
});
