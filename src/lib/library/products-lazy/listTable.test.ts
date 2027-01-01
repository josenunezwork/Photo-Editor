/** How a list is read where a cell has a comma and nobody put quotes around it: no amount is cut, and no cell is lost without a word. */
import { describe, expect, it } from 'vitest';

import { parseListTable, tooManyCells } from './listTable';

/** The last of the cells that the first line names, in each row, and the lines that nobody can read. */
function read(...lines: readonly string[]): readonly [readonly (string | undefined)[], readonly number[]] {
  const { across, longer, rows } = parseListTable(lines.join('\n'));
  return [rows.slice(1).map((row) => row[across - 1]), longer];
}

describe('a list with a comma in a cell', () => {
  it('takes the thousands of a price together, and says which', () => {
    const { across, joined, longer, rows } = parseListTable('sku,Name,Price\nA-1,Clay bowl,1,299\nA-2,Blue mug,899\nA-3,Oak plate,"2,450.00"\nA-4,Sofa,£12,299.50\n');
    expect(rows).toEqual([['sku', 'Name', 'Price'], ['A-1', 'Clay bowl', '1,299'], ['A-2', 'Blue mug', '899'], ['A-3', 'Oak plate', '2,450.00'], ['A-4', 'Sofa', '£12,299.50']]);
    expect([across, joined, longer]).toEqual([3, [{ row: 1, at: 2, text: '1,299' }, { row: 4, at: 2, text: '£12,299.50' }], []]);
  });

  it('leaves a row as it is that could be read in two ways, or in none, and says why', () => {
    // 200 may belong to the stock or to the price; a name has no thousands; and 24,120 beside a mug for 18 is a price and another number.
    expect(read('sku,Stock,Price', 'A-1,900,$900', 'A-2,1,200,300', 'A-3,7,1,250')).toEqual([['$900', '200', '1,250'], [2]]);
    expect(read('sku,Name,Price', 'A-1,Mug,$30', 'A-2,Vase, tall,$30')).toEqual([['$30', 'tall'], [2]]);
    expect(read('sku,Name,Price', 'A-1,Mug,18', 'A-2,Cup,24,120')).toEqual([['18', '24'], [2]]);
    expect(tooManyCells(parseListTable('sku,Name,Price\nA-2,Vase, tall,$30'), 1)).toMatch(/has 4 cells, .* only 3: “A-2”, “Vase”, “tall”, “\$30”/u);
  });

  it('believes it without another row only where the end can be nothing but money', () => {
    expect(read('Name,Price', 'Sofa,1,299.00', 'Bed,2,450 €')).toEqual([['1,299.00', '2,450 €'], []]);
    expect(read('Name,Price', 'Sofa,1,299', 'Bed,2,450')).toEqual([['1', '2'], [1, 2]]);
  });

  it('leaves other lists as they are: one parted by semicolons, a column without a name, clear cells behind the last, whole numbers in columns of their own', () => {
    expect(read('Name;Price', 'Sofa;1,299', 'Bed;2;450')).toEqual([['1,299', '2'], [2]]);
    expect(parseListTable('Name,Price,\nSofa,12,blue').rows).toEqual([['Name', 'Price', ''], ['Sofa', '12', 'blue']]);
    expect(read('Name,Price', 'Sofa,12,,', 'Bed,14')).toEqual([['12', '14'], []]);
    expect(parseListTable('sku,Stock,Price\nA-1,12,299\nA-2,1,450').joined).toEqual([]);
  });
});
