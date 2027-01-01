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

  const H = 'sku,Name,Price,Badge', SOUND = ['A-2,Blue mug,$899.00,Sale', 'A-3,Oak plate,$450.00,New'];
  it.each([
    ['the last cell is empty', [H, 'A-1,Clay bowl,$1,299.00,', ...SOUND], 2, '$1,299.00'],
    ['two are empty', ['sku,Name,Price,Badge,Note', 'A-1,Clay bowl,$1,299.00,,', 'A-2,Blue mug,$899.00,Sale,x'], 2, '$1,299.00'],
    ['it is the only row', [H, 'A-1,Clay bowl,$1,299.00,'], 2, '$1,299.00'],
    ['one in the middle is empty, too', ['sku,Name,Price,Badge', 'A-1,,$1,299.00,', ...SOUND], 2, '$1,299.00'],
    ['the first is empty, too', [H, ',Clay bowl,$1,299.00,', ...SOUND], 2, '$1,299.00'],
    ['a name in quotes has a comma', [H, 'A-1,"Bowl, large",$1,299.00,', ...SOUND], 2, '$1,299.00'],
    ['the price is in quotes', [H, 'A-1,Clay bowl,"$1,299.00",', ...SOUND], 2, '$1,299.00'],
  ] as const)('has the whole price where %s', (_, lines, at, price) => {
    const { longer, rows } = parseListTable(lines.join('\n'));
    expect([rows[1]![at], rows[1]!.length, longer]).toEqual([price, rows[0]!.length, []]);
  });

  it.each([
    ['the empty cell was not written', [H, 'A-1,Clay bowl,$1,299.00', ...SOUND]],
    ['no row has a badge', [H, 'A-1,Clay bowl,$1,299', 'A-2,Blue mug,$899,']],
    ['the stock is empty, or the last comma one too many', ['sku,Name,Price,Stock', 'A-1,Clay bowl,1,299,', 'A-2,Blue mug,18,40']],
    ['the stock is missing in other rows', ['sku,Price,Stock', 'A-1,1,299', 'A-2,5,40', 'A-3,7,']],
    ['cents stand in the place of the stock', ['sku,Price,Stock', 'A-1,$1,299.00', 'A-2,$5,40']],
    ['the name is missing', ['sku,Name,Price', 'A-1,$1,299.00', 'A-2,Mug,$8.00']],
    ['the name is missing, and the end is empty', [H, 'A-1,$1,299.00,', ...SOUND]],
    ['there are two prices and one is parted', ['sku,Was,Now,Badge', 'A-1,$1,299,$999', 'A-2,$30,$20,Sale']],
    ['there are two prices, one is parted, and the end is empty', ['sku,Was,Now,Badge', 'A-1,$1,299,$999,', 'A-2,$30,$20,Sale']],
    ['there are two prices and both are parted', ['sku,Was,Now,Badge', 'A-1,$1,299,$1,100,', 'A-2,$30,$20,Sale']],
    ['the second price is missing', ['sku,Was,Now', 'A-1,$1,299', 'A-2,$30,$20']],
    ['the comma stands before the cents', [H, 'A-1,Clay bowl,1.299,00,', 'A-2,Blue mug,8,Sale']],
    ['the comma stands before the cents, and there is a badge', [H, 'A-1,Clay bowl,1.299,00,New', 'A-2,Blue mug,8,Sale']],
    ['the comma stands before the cents, beside a stock', ['sku,Price,Stock', 'A-1,12,50 €', 'A-2,8 €,40']],
    ['cents without a sign stand under the badge', [H, 'A-1,Clay bowl,12,50', 'A-2,Blue mug,8,Sale']],
    ['the price is far over the others', [H, 'A-1,Clay bowl,$12,299.00,', 'A-2,Blue mug,$9,Sale']],
  ] as const)('names the row where %s', (_, lines) => {
    const table = parseListTable(lines.join('\n'));
    expect([table.longer, table.joined]).toEqual([[1], []]);
    expect(tooManyCells(table, 1)).toContain('needs quotes around it');
  });

  it.each([
    'sku,Price,Stock\nA-1,1,299', 'sku,Price,Stock\nA-1,5,120\nA-2,7,15', 'sku,Price,Stock\nA-1,5,120,\nA-2,7,15,', 'sku,Was,Now\nA-1,$900,$850\nA-2,$5,$120', 'sku,Price,Stock\nA-1,$5,40\nA-2,$8,120\nA-3,$12,7',
    'id,Price,Name\n100,299.00,Cup\n2001,8.00,Mug\n2002,,Jug', 'sku,Name,Price,Badge\nA-1,Cup,$5.00,\nA-2,Mug,$7.00,New', 'Name;Price;Badge\nBowl;$1;299.00\nMug;$8;New',
  ])('believes what is plainly in columns of its own: %s', (text) => {
    const { joined, longer } = parseListTable(text);
    expect([joined, longer]).toEqual([[], []]);
  });

  it('leaves other lists as they are: one parted by semicolons, a column without a name, clear cells behind the last, whole numbers in columns of their own', () => {
    expect(read('Name;Price', 'Sofa;1,299', 'Bed;2;450')).toEqual([['1,299', '2'], [2]]);
    expect(parseListTable('Name,Price,\nSofa,12,blue').rows).toEqual([['Name', 'Price', ''], ['Sofa', '12', 'blue']]);
    expect(read('Name,Price', 'Sofa,12,,', 'Bed,14')).toEqual([['12', '14'], []]);
    expect(parseListTable('sku,Stock,Price\nA-1,12,299\nA-2,1,450').joined).toEqual([]);
  });
});
