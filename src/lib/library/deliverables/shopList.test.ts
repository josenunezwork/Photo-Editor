/** Proves the list a shop imports: what was read in goes out cell by cell, and only picture cells change. */
import { describe, expect, it } from 'vitest';

import { pictureAddressStart, readShopTable, shopListFromPhotos, shopListFromTable, type ShopListPhoto, type ShopTable } from './shopList';

const AT = { addressStart: 'https://shop.example/files/', titleAsAltText: false };
const FILL_IN = { addressStart: null, titleAsAltText: false };
const read = (text: string) => { const table = readShopTable(text); if (typeof table === 'string') throw new Error(table); return table; };
const at = (table: ShopTable, name: string) => table.header.indexOf(name);
const photo = (title: string, more: Partial<ShopListPhoto> = {}): ShopListPhoto => ({ title, file: `${title} neu.jpg`, ...more });

const HEADER = 'Handle,Title,Body (HTML),Variant SKU,Variant Price,Image Src,Image Position,Image Alt Text,Variant Image,Status';
const LIST = [
  HEADER,
  'becher,"Becher ""Müller"", groß","<p>Zeile 1\nZeile 2, mit Komma</p>",B-ROT,-5.00,https://old.example/f/becher-1.jpg?v=3,1,"Rot, vorn",https://old.example/f/becher-1.jpg?v=9,active',
  'becher,,, B-BLAU ,18.00,https://old.example/f/becher-2.jpg,2,,https://old.example/f/becher-2.jpg,',
  'becher,,,,,https://old.example/f/becher-3.jpg,3,Boden,,',
  'vase,=Vase,"",V-1,20,,,,,draft',
  'unbeteiligt,Teller,,T-1,9,https://old.example/f/teller.jpg,1,,,active',
].join('\r\n') + '\r\n';

describe('from the shop’s own list', () => {
  const table = read(LIST);
  const vase = Array.from({ length: 8 }, (_, index) => photo(`IMG_${index.toString()}`, { sku: 'v-1', imagePosition: 8 - index }));
  // becher-3 was held: it is not among the exported photos.
  const list = shopListFromTable(table, [photo('becher-2.jpg'), photo('becher-1.jpg'), ...vase, photo('fremd')], AT);
  const out = read(list.csv);

  it('changes nothing but picture cells', () => {
    const kept = out.rows.filter((_, index) => index < 4 || index === out.rows.length - 1);
    expect(kept).toHaveLength(table.rows.length);
    const free = new Set(['Image Src', 'Image Position', 'Variant Image'].map(name => at(table, name)));
    expect(out.header).toEqual(table.header);
    table.rows.forEach((row, index) => row.forEach((cell, column) => { if (!free.has(column)) expect(kept[index]![column]).toBe(cell); }));
    expect(kept[4]).toEqual(table.rows[4]);
  });

  it('replaces a picture in its place, for its variant too, and leaves a held photo’s old one', () => {
    const src = at(out, 'Image Src'), variant = at(out, 'Variant Image');
    expect(out.rows.slice(0, 3).map(row => row[src])).toEqual([
      'https://shop.example/files/becher-1.jpg%20neu.jpg', 'https://shop.example/files/becher-2.jpg%20neu.jpg', 'https://old.example/f/becher-3.jpg',
    ]);
    expect(out.rows.slice(0, 3).map(row => row[variant])).toEqual([out.rows[0]![src], out.rows[1]![src], '']);
  });

  it('adds eight pictures to one product in their order, together', () => {
    const rows = out.rows.slice(3, 11);
    expect(rows.map(row => row[0])).toEqual(Array(8).fill('vase'));
    expect(rows.map(row => row[at(out, 'Image Position')])).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(rows[0]![at(out, 'Image Src')]).toContain('IMG_7');
    expect(rows[7]![at(out, 'Image Src')]).toContain('IMG_0');
    expect(list).toMatchObject({ products: 2, replaced: 2, added: 8, unplaced: [{ photo: { title: 'fremd' }, why: 'not-in-list' }] });
  });

  it('without an address names the files and leaves every old address alone', () => {
    const named = read(shopListFromTable(table, [photo('becher-1.jpg')], FILL_IN).csv);
    expect(named.rows.map(row => row.slice(0, table.header.length))).toEqual(table.rows);
    expect(named.rows[0]!.slice(table.header.length)).toEqual(['becher-1.jpg neu.jpg', 'becher-1.jpg neu.jpg']);
  });

  it('knows a product by its handle or code and a number in the photo’s name, and by nothing looser', () => {
    const named = shopListFromTable(table, [photo('Vase-10.jpg'), photo('vase-2'), photo('V-1_3'), photo('vasen-1'), photo('vase rot')], AT);
    expect(read(named.csv).rows.filter(row => row[0] === 'vase').map(row => row[at(table, 'Image Src')]!.split('/').pop())).toEqual([
      'vase-2%20neu.jpg', 'V-1_3%20neu.jpg', 'Vase-10.jpg%20neu.jpg',
    ]);
    expect(named.unplaced.map(entry => entry.photo.title)).toEqual(['vasen-1', 'vase rot']);
  });

  it('gives a variant its own photo only when the photos tell variants apart', () => {
    const plain = read('Handle,Variant SKU,Image Src,Variant Image\nhut,H-1,,\nhut,H-2,,\n');
    const variants = (photos: ShopListPhoto[]) => read(shopListFromTable(plain, photos, AT).csv).rows.map(row => row[3]);
    expect(variants([photo('a', { sku: 'H-2' }), photo('b', { sku: 'H-1' })])).toEqual(['https://shop.example/files/b%20neu.jpg', 'https://shop.example/files/a%20neu.jpg']);
    expect(variants([photo('a', { sku: 'H-1' }), photo('b', { sku: 'H-1' })])).toEqual(['', '']);
  });
});

it('refuses a list it would have to guess at', () => {
  expect(readShopTable('Handle,Title\na,"never closed\nb,B')).toBe('broken');
  expect(readShopTable('Name,Price\nMug,3')).toBe('no-handle');
  expect(readShopTable('Handle,Title\n')).toBe('empty');
  expect(read('\ufeffHandle;Title\nmug;Clay, blue').rows).toEqual([['mug', 'Clay, blue']]);
});

it('without a list writes only what is known, and names a photo without a product', () => {
  const list = shopListFromPhotos([photo('b', { handle: 'mug', productTitle: 'Mug, "blue"', imagePosition: 3 }), photo('a', { handle: 'mug', imagePosition: 1 }), photo('c'), photo('Mug-4')], AT);
  const out = read(list.csv);
  expect(out.header).toEqual(['Handle', 'Title', 'Image Src', 'Image Position']);
  expect(out.rows).toEqual([['mug', 'Mug, "blue"', 'https://shop.example/files/a%20neu.jpg', '1'], ['mug', '', 'https://shop.example/files/b%20neu.jpg', '2'], ['mug', '', 'https://shop.example/files/Mug-4%20neu.jpg', '3']]);
  expect(list.unplaced.map(entry => entry.photo.title)).toEqual(['c']);
});

it('reads the shared part of an address from one picture', () => {
  expect(pictureAddressStart(' https://shop.example/s/files/a%20b.jpg?v=17 ')).toEqual({ start: 'https://shop.example/s/files/', file: 'a b.jpg' });
  expect(pictureAddressStart('https://shop.example/files/')).toEqual({ start: 'https://shop.example/files/', file: null });
  expect(pictureAddressStart('mug.jpg')).toBeNull();
});
