/** What cg.variants hears of a list beside its rows: amounts that were read as one, rows that nobody can read, and columns that were never read. */
import { expect, it } from 'vitest';

import { listRead } from './pyDeskRows';

it('says what was read as one, and names a row that nobody can read, by its place among the rows', async () => {
  const { columns, joined, rows, wrong } = await listRead('list.csv', 'sku,Name,Price\nA-1,Clay bowl,1,299\nA-2,Vase, tall,$30\nA-3,Blue mug,899\n');
  expect([columns, rows.length, rows[0]]).toEqual([['sku', 'Name', 'Price'], 3, { sku: 'A-1', Name: 'Clay bowl', Price: '1,299' }]);
  expect(joined).toEqual([{ row: 0, column: 'Price', text: '1,299' }]);
  expect(wrong).toEqual([{ row: 1, why: expect.stringContaining('“Vase”, “tall”, “$30”') }]);
});

it('says that the app reads no more than 60 columns where a list has more', async () => {
  const wide = (many: number): string => [Array.from({ length: many }, (_, n) => `c${n.toString()}`), Array.from({ length: many }, () => 'x')].map((cells) => cells.join(',')).join('\n');
  expect([(await listRead('list.csv', wide(60))).isCut, (await listRead('list.csv', wide(61))).isCut]).toEqual([false, true]);
});
