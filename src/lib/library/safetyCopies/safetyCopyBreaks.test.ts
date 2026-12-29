import { expect, it } from 'vitest';
import { breakNames, edit, stopNames, tryRuns } from './safetyCopyBreaks.fixture';

/** The person's own files, two of them under the name of our mark. */
const own = {
  '/safety-copies.json': 'my list, not JSON', '/Projects/package.json': '{}', '/Photos/holiday.jpg': 'mine',
  '/Project Copies/safety-copies.json': 'my list, not JSON', '/Project Copies/Projects/package.json': '{}', '/Project Copies/Photos/holiday.txt': 'mine',
};

it('keeps the promise when a break meets the first copy, a later one, or a folder with files of the person', async () => {
  expect(await tryRuns(breakNames.flatMap(name => [{ rounds: [[name]], beforeFirstCopy: true }, { rounds: [[name]], own }]))).toEqual([]);
});

it('keeps the promise when a break meets an edit, and the next edit comes before a quiet round', async () => {
  expect(await tryRuns(breakNames.map(name => ({ rounds: [[...edit, name], edit] })))).toEqual([]);
});

it('keeps the promise through every two breaks, one after the other', async () => {
  const names = breakNames.filter(name => !stopNames.includes(name));
  expect(await tryRuns(names.flatMap(first => names.map(second => ({ rounds: [[first], [second]] }))))).toEqual([]);
});

it('never counts an edited photo as copied by its earlier state', async () => {
  expect(await tryRuns([{ rounds: [['photo edited', 'photo cannot be packed', 'copied photos away'], ['photo cannot be packed']] }])).toEqual([]);
});
