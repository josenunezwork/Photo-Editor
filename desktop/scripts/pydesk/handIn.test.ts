import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';

import { markOf, printOf } from './handIn';
import { MOST_FILES } from './deskLimits';
import { savedFor } from './savedFiles';

const at = mkdtempSync(join(tmpdir(), 'hand-in-'));
afterAll(() => { rmSync(at, { recursive: true, force: true }); });

it('reads no file to its end that says it has 100 TB, and ends at Stop', async () => {
  const empty = join(at, 'list.csv');
  writeFileSync(empty, ''); truncateSync(empty, 100 * 1024 ** 4);
  expect(await markOf(empty)).toMatch(/^109951162777600 /u);
  const halt = new AbortController(), over = expect(printOf(empty, halt.signal)).rejects.toThrow();
  setTimeout(() => { halt.abort(); }, 20);
  await over;
});

it('hands over every file of a large set, and says so where there are too many', async () => {
  const work = join(at, 'work');
  mkdirSync(work);
  const names = (many: number): string[] => Array.from({ length: many }, (_, n) => `card-${n}.txt`);
  for (const name of names(300)) writeFileSync(join(work, name), '1');
  const some = await savedFor(work, ['card-0.txt'], '');
  expect([some.beside.length, some.more]).toEqual([299, []]);
  for (const name of names(MOST_FILES + 1)) writeFileSync(join(work, name), '1');
  expect((await savedFor(work, ['card-0.txt'], '')).more).toEqual([`1 of the ${MOST_FILES + 1} files that it made, for ${MOST_FILES} is the most at once`]);
});
