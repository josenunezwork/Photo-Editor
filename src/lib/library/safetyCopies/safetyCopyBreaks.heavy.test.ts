import { expect, it } from 'vitest';
import { BREAKS, tryRuns } from './safetyCopyBreaks.fixture';

it('keeps the promise through every three breaks at once', async () => {
  const names = Object.keys(BREAKS);
  const threes = names.flatMap((a, i) => names.slice(i + 1).flatMap((b, j) => names.slice(i + j + 2).map(c => ({ breaks: [a, b, c], together: true }))));
  expect(await tryRuns(threes)).toEqual([]);
});
