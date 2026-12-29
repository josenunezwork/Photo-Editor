import { expect, it } from 'vitest';
import { BREAKS, tryRuns } from './safetyCopyBreaks.fixture';

const names = Object.keys(BREAKS);
/** The person's own files, two of them under the name of our mark. */
const own = {
  '/safety-copies.json': 'my list, not JSON', '/Projects/package.json': '{}', '/Photos/holiday.jpg': 'mine',
  '/Project Copies/safety-copies.json': 'my list, not JSON', '/Project Copies/Projects/package.json': '{}', '/Project Copies/Photos/holiday.txt': 'mine',
};

it('keeps the promise when a break meets the first copy, a later one, or a folder with files of the person', async () => {
  expect(await tryRuns(names.flatMap(name => [{ breaks: [name], beforeFirstCopy: true }, { breaks: [name], own }]))).toEqual([]);
});

it('keeps the promise through every two breaks, one after the other', async () => {
  const isAtStep = (name: string) => name.includes(' at step ');
  // Two windows that stop at two steps are tried together in the heavy file.
  expect(await tryRuns(names.flatMap(first => names.filter(second => !isAtStep(first) || !isAtStep(second)).map(second => ({ breaks: [first, second] }))))).toEqual([]);
});

it('never counts an edited photo as copied by its earlier state', async () => {
  expect(await tryRuns([{ breaks: ['photo edited', 'photo cannot be packed', 'copied photos away'], together: true }])).toEqual([]);
});
