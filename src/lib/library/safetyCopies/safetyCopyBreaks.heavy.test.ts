import { expect, it } from 'vitest';
import { breakNames, edit, stopNames, tryRuns } from './safetyCopyBreaks.fixture';

it('keeps the promise through every three breaks at once', async () => {
  const threes = breakNames.flatMap((a, i) => breakNames.slice(i + 1).flatMap((b, j) => breakNames.slice(i + j + 2).map(c => ({ rounds: [[a, b, c]] }))));
  expect(await tryRuns(threes)).toEqual([]);
});

it('keeps the promise when a window stops during an edit, and any other break comes next', async () => {
  expect(await tryRuns(stopNames.flatMap(stop => breakNames.map(next => ({ rounds: [[...edit, stop], [next]] }))))).toEqual([]);
});
