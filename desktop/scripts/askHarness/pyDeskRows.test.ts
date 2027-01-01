/** How a list is read where a cell has a comma and nobody put quotes around it: no amount is cut, and no cell is lost without a word. */
import { describe, expect, it } from 'vitest';

import { listRead } from './pyDeskRows';

const read = async (...lines: readonly string[]): Promise<readonly [readonly (string | undefined)[], readonly number[]]> => {
  const { columns, rows, wrong } = await listRead('list.csv', lines.join('\n'));
  return [rows.map((row) => row[columns.at(-1)!]), wrong.map(({ row }) => row + 1)];
};

describe('a list with a comma in a cell', () => {
  it('takes the thousands of a price together, and says which', async () => {
    const { columns, joined, rows, wrong } = await listRead('list.csv', 'sku,Name,Price\nA-1,Clay bowl,1,299\nA-2,Blue mug,899\nA-3,Oak plate,"2,450.00"\nA-4,Sofa,£12,299.50\n');
    expect(columns).toEqual(['sku', 'Name', 'Price']);
    expect(rows.map(({ Name, Price }) => [Name, Price])).toEqual([['Clay bowl', '1,299'], ['Blue mug', '899'], ['Oak plate', '2,450.00'], ['Sofa', '£12,299.50']]);
    expect([joined, wrong]).toEqual([[{ row: 0, column: 'Price', text: '1,299' }, { row: 3, column: 'Price', text: '£12,299.50' }], []]);
  });

  it('names a row that could be read in two ways, or in none', async () => {
    // 200 may belong to the stock or to the price; a name has no thousands; and 24,120 beside a mug for 18 is a price and another number.
    expect(await read('sku,Stock,Price', 'A-1,900,$900', 'A-2,1,200,300', 'A-3,7,1,250')).toEqual([['$900', '200', '1,250'], [2]]);
    expect(await read('sku,Name,Price', 'A-1,Mug,$30', 'A-2,Vase, tall,$30')).toEqual([['$30', 'tall'], [2]]);
    expect(await read('sku,Name,Price', 'A-1,Mug,18', 'A-2,Cup,24,120')).toEqual([['18', '24'], [2]]);
  });

  it('believes it without another row only where the end can be nothing but money', async () => {
    expect(await read('Name,Price', 'Sofa,1,299.00', 'Bed,2,450 €')).toEqual([['1,299.00', '2,450 €'], []]);
    expect(await read('Name,Price', 'Sofa,1,299', 'Bed,2,450')).toEqual([['1', '2'], [1, 2]]);
  });

  it('leaves other lists as they are: one parted by semicolons, a column without a name, and clear cells behind the last', async () => {
    expect(await read('Name;Price', 'Sofa;1,299', 'Bed;2;450')).toEqual([['1,299', '2'], [2]]);
    expect((await listRead('list.csv', 'Name,Price,\nSofa,12,blue')).rows).toEqual([{ Name: 'Sofa', Price: '12', 'column 3': 'blue' }]);
    expect(await read('Name,Price', 'Sofa,12,,', 'Bed,14')).toEqual([['12', '14'], []]);
  });
});
