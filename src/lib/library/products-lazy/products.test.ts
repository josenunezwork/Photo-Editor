import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { editProduct, invertedPatch, movePhotosToProduct, placeProducts, productPatch, removeProduct, renamePhotos, saveProduct, setPhotoShots, setShotList, undonePatch } from './productEdits';
import { matchPhotosToList, planPlacements, savedProductsNotInList, valuesEmptiedByList } from './productListMatch';
import { csvText, decodeListBytes, guessListColumns, listedProducts, parseListTable, productListCsvRows } from './productListTable';
import { countPhotosNamedByOldCode, planPhotoNames, readSavedRenamePattern, saveRenamePattern } from './productNames';
import { DEFAULT_SHOTS, productRows, readProductSheet } from '@/lib/library/productSheet';
import { editedShots } from './productShots';

const photo = (id: string, title: string, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef =>
  ({ id, title, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'reference', name: title }, ...extra }) as unknown as LibraryDocumentRef;
const project = (documents: LibraryDocumentRef[], extra: Partial<LibraryProject> = {}): LibraryProject =>
  ({ id: 'p', name: 'Shop', createdAt: 1, updatedAt: 1, documents, ...extra });
const fields = (name: string, code = '', variant = '', note = '') => ({ name, code, variant, note });

describe('stored sheet', () => {
  it('skips a bad row, keeps it on write, and ignores a newer version', () => {
    const bad = { id: 7 };
    const stored = project([], { productSheet: { version: 1, products: [bad, { id: 'a', name: 'Tray', code: 9 }, { id: 'a', name: 'Twin' }] } as never });
    expect(readProductSheet(stored).products).toEqual([{ id: 'a', name: 'Tray' }]);
    const next = saveProduct(stored, { id: 'b', photos: [], code: null }, fields('Bowl'));
    expect(next.productSheet!.products[0]).toBe(bad);
    const newer = project([], { productSheet: { version: 2, products: [{ id: 'a', name: 'X' }] } as never });
    expect(readProductSheet(newer)).toMatchObject({ products: [], writable: false });
    expect(() => setShotList(newer, DEFAULT_SHOTS)).toThrow(/newer/u);
    for (const junk of [null, 3, 'x', [], { version: 1 }]) expect(readProductSheet({ productSheet: junk as never }).products).toEqual([]);
  });

  it('keeps what another build added to the sheet and its rows through edits, imports and undo', () => {
    const products = [{ id: 'a', name: 'Tray', code: 'T-1', price: 5 }, { id: 'a', name: 'Twin' }];
    const stored = project([], { productSheet: { version: 1, season: 'fall', products } as never });
    const edited = saveProduct(stored, { id: 'a', photos: [], code: 'T-1' }, fields('Oak Tray', 'T-1'));
    expect(edited.productSheet).toEqual({ version: 1, season: 'fall', products: [{ id: 'a', name: 'Oak Tray', code: 'T-1', price: 5 }, products[1]] });
    expect(undonePatch(edited, 1, productPatch(stored, edited)).project!.productSheet).toEqual(stored.productSheet);
    // A list of codes alone must not rename the product to its code.
    const imported = placeProducts(edited, planPlacements(edited, [], [{ key: 'k', line: 2, name: 'T-1', code: 'T-1', files: [] }], new Map()));
    expect(imported.productSheet).toEqual(edited.productSheet);
  });

  it('undo of a product change keeps a later rating and new picture', () => {
    const before = project([photo('1', 'a')]);
    const after = saveProduct(before, { id: 'x', photos: before.documents, code: null }, fields('Tray', 'T1'));
    const later = { ...after, documents: after.documents.map(ref => ({ ...ref, rating: 5, thumbnail: 'kept', versions: [] })) };
    expect(undonePatch(later, 1, productPatch(before, after)).project!.documents).toEqual([{ ...before.documents[0], rating: 5, thumbnail: 'kept', versions: [] }]);
  });

  it('stores the group on every photo with the details, and one undo takes both back', () => {
    const before = project([photo('1', 'tray a'), photo('2', 'tray b', { product: { sku: 'KEEP' } }), photo('3', 'other')]);
    const row = { id: 'stem:tray', photos: before.documents.slice(0, 2), code: null };
    const after = saveProduct(before, row, fields('Walnut Tray', 'WT-1', 'Walnut'));
    expect(after.documents.map(ref => ref.productFamily)).toEqual([
      { kind: 'family', id: 'stem:tray', label: 'Walnut Tray' }, { kind: 'family', id: 'stem:tray', label: 'Walnut Tray' }, undefined]);
    expect(after.documents.map(ref => ref.product?.sku)).toEqual(['WT-1', 'KEEP', undefined]);
    const patch = productPatch(before, after);
    const undone = undonePatch(after, 1, patch);
    expect(undone.outcome).toEqual({ status: 'done', restored: 2, changedSince: 0, missing: 0 });
    expect(undone.project!.documents).toEqual(before.documents);
    expect('productSheet' in undone.project!).toBe(false);
    const redone = undonePatch(undone.project!, 1, invertedPatch(patch), true);
    expect(redone.project!.documents).toEqual(after.documents);
    expect(redone.project!.productSheet).toEqual(after.productSheet);
  });

  it('leaves a photo changed since alone, and redo refuses the lot', () => {
    const before = project([photo('1', 'a'), photo('2', 'b')]);
    const after = setPhotoShots(before, new Map([['1', 'front'], ['2', 'front']]));
    const patch = productPatch(before, after);
    const moved = setPhotoShots(after, new Map([['2', 'angle']]));
    const { project: undone, outcome } = undonePatch(moved, 1, patch);
    expect(outcome).toMatchObject({ restored: 1, changedSince: 1 });
    expect(undone!.documents.map(ref => ref.shot)).toEqual([undefined, 'angle']);
    expect(undonePatch(undone!, 1, invertedPatch(patch), true).project).toBeNull();
    expect(undonePatch({ ...after, deletedAt: 5 }, 1, patch).outcome.status).toBe('deleted');
    expect(undonePatch({ ...after, createdAt: 2 }, 1, patch).outcome.status).toBe('gone');
  });

  it('gives a group found by shape an id of its own that no other photo stores', () => {
    const stored = project([photo('1', 'a'), photo('2', 'b'), photo('3', 'c', { productFamily: { kind: 'family', id: 'manual:1', label: 'Old' } })]);
    const next = saveProduct(stored, { id: 'shape:1', photos: stored.documents.slice(0, 2), code: null }, fields('New'));
    expect(next.productSheet!.products[0]!.id).toBe('manual:1:2');
    expect(next.documents[2]).toBe(stored.documents[2]);
  });

  it('adds a second edit made before the first was shown, and moves a photo with the right code', () => {
    const start = project([photo('1', 'a'), photo('2', 'b'), photo('3', 'c', { product: { sku: 'OLD' } }), photo('4', 'd')]);
    const row = { id: 'shape:1', name: 'Group', code: null, variant: null, note: null, saved: false, photos: start.documents.slice(0, 2) };
    const next = editProduct(editProduct(start, row, { name: 'Tray' }), row, { code: 'T1' });
    expect(next.productSheet!.products).toEqual([{ id: 'manual:1', name: 'Tray', code: 'T1' }]);
    const moved = movePhotosToProduct(next, { ...row, id: 'manual:1' }, new Map([['3', 'OLD'], ['4', null]]));
    expect(moved.documents.map(ref => ref.product?.sku)).toEqual(['T1', 'T1', 'T1', 'T1']);
    expect(moved.productSheet).toEqual(next.productSheet);
  });

  it('puts a removed product back where it stood', () => {
    const stored = project([], { productSheet: { version: 1, products: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }] } });
    const next = removeProduct(stored, 'b');
    expect(undonePatch(next, 1, productPatch(stored, next)).project!.productSheet!.products.map(row => row.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('rows', () => {
  it('finds a saved product again when its group shows under another id, alone, or without photos', () => {
    const family = (id: string) => ({ productFamily: { kind: 'family' as const, id, label: 'Renamed' } });
    const documents = [photo('1', 'a', family('stem:a')), photo('2', 'b', family('stem:a')), photo('3', 'c', family('list:1'))];
    const rows = productRows(documents, [{ id: 'stem:a', name: 'A', code: 'A1' }, { id: 'list:1', name: 'One' }, { id: 'list:2', name: 'Two' }],
      [{ id: 'stem:a:scenes', label: 'Renamed', photos: documents.slice(0, 2) }]);
    expect(rows.map(row => [row.id, row.name, row.code, row.photos.length])).toEqual([['stem:a', 'Renamed', 'A1', 2], ['list:1', 'Renamed', null, 1], ['list:2', 'Two', null, 0]]);
  });
});

describe('shots', () => {
  it('keeps ids over a rename and never reuses one', () => {
    expect(editedShots([{ id: 'front', label: 'Head on' }, { id: null, label: 'Back' }, { id: null, label: 'back' }, { id: null, label: ' ' }, { id: null, label: '前' }], ['front', 'back']))
      .toEqual([{ id: 'front', label: 'Head on' }, { id: 'back-2', label: 'Back' }, { id: 'shot', label: '前' }]);
  });
});

describe('product list', () => {
  const messy = () => {
    const lines = ['SKU;Product name;Colour;File names'];
    for (let index = 1; index <= 200; index += 1) lines.push(`"MB-${(1000 + index).toString()}";"Mailbox ""${index.toString()}"" größe";Weiß;`);
    lines.splice(5, 0, '', ';;;');
    lines.push('MB-1001;Another name;;extra shot.jpg', '"MB 1002";"Mailbox ""2"" größe";Weiß;https://shop.example/files/two%20up.jpg?v=3', ';;;lonely.jpg');
    return lines.join('\r\n');
  };

  it('reads a messy 200-row list', () => {
    const table = parseListTable(`\ufeff${messy()}`);
    const { hasHeadings, mapping } = guessListColumns(table);
    expect({ hasHeadings, mapping }).toEqual({ hasHeadings: true, mapping: { code: 0, name: 1, variant: 2, files: 3, note: null } });
    const { products, issues } = listedProducts(table, mapping, hasHeadings);
    expect(products).toHaveLength(200);
    expect(products[0]).toMatchObject({ name: 'Mailbox "1" größe', code: 'MB-1001', variant: 'Weiß', files: ['extra shot.jpg'] });
    expect(products[1]!.files).toEqual(['two up.jpg', 'lonely.jpg']);
    expect(issues).toEqual([{ line: 204, kind: 'same-code', code: 'MB-1001', usedLine: 2 }]);
  });

  it('reads tabs, no headings, inch marks, an unclosed quote and the Windows alphabet', () => {
    const tabs = parseListTable('WT-1\tWalnut Tray 12" wide\nWT-2\tOak Tray 10" wide\n');
    expect(guessListColumns(tabs)).toMatchObject({ hasHeadings: false, mapping: { code: 0, name: 1 } });
    expect(guessListColumns(parseListTable('Number,Name,Color,Price\n0815,Vase,Blue,"9,90"\n')).mapping).toMatchObject({ code: 0, name: 1, variant: 2 });
    expect(tabs.rows[0]![1]).toBe('Walnut Tray 12" wide');
    expect(parseListTable('sku,name\n1,"Tray\n2,Bowl').rows).toHaveLength(3);
    expect(decodeListBytes(new Uint8Array([0x47, 0x72, 0xfc, 0x6e]))).toBe('Grün');
    expect(parseListTable('').rows).toEqual([]);
  });

  it('is sure only of whole, single matches', () => {
    const list = 'code,name,colour\nMB-1001,Steel Mailbox,\nMB-1002,Oak Tray,Light\nMB-1003,Oak Tray,Dark\n77,Bowl,\n';
    const table = parseListTable(list);
    const { mapping } = guessListColumns(table);
    const { products } = listedProducts(table, mapping, true);
    const key = (code: string) => products.find(row => row.code === code)!.key;
    const names = ['mb1001_front_2.jpg', 'MB-1001-XL.jpg', 'oak tray.jpg', 'oak-tray-dark-1.jpg', 'party 77 people.jpg', '77.jpg', 'IMG_1.jpg', 'steel-mailbox-angle.jpg', 'mb-1001 mb-1002.jpg'];
    const matches = matchPhotosToList(names.map((title, index) => ({ id: index.toString(), title, fileName: title, rowId: index === 6 || index === 7 ? 'g' : null })), products);
    expect(matches.map(match => [names[Number(match.photoId)], match.sure, match.options.map(option => option.key)])).toEqual([
      ['mb1001_front_2.jpg', true, [key('MB-1001')]],
      ['MB-1001-XL.jpg', false, [key('MB-1001')]],
      ['oak tray.jpg', false, [key('MB-1002'), key('MB-1003')]],
      ['oak-tray-dark-1.jpg', true, [key('MB-1003')]],
      ['party 77 people.jpg', false, [key('77')]],
      ['77.jpg', true, [key('77')]],
      ['IMG_1.jpg', false, [key('MB-1001')]],
      ['steel-mailbox-angle.jpg', true, [key('MB-1001')]],
      ['mb-1001 mb-1002.jpg', false, [key('MB-1001'), key('MB-1002')]],
    ]);
  });

  it('takes over a whole group, splits a mixed one, and updates a product on the next import', () => {
    const documents = [photo('1', 'a1'), photo('2', 'a2'), photo('3', 'b1'), photo('4', 'b2')];
    const start = project(documents);
    const rows = productRows(documents, [], [{ id: 'stem:a', label: 'A', photos: documents.slice(0, 2) }, { id: 'stem:b', label: 'B', photos: documents.slice(2) }]);
    const products = [{ key: 'a', line: 2, name: 'Apple', code: 'A1', files: [] }, { key: 'b', line: 3, name: 'Bean', files: [] }, { key: 'c', line: 4, name: 'Corn', files: [] }];
    const placed = planPlacements(start, rows, products, new Map([['1', 'a'], ['2', 'a'], ['3', 'b']]));
    expect(placed[0]!.product.id).toBe('stem:a');
    expect(placed[1]!.product.id).toMatch(/^list:/u);
    const next = placeProducts(start, placed);
    expect(next.documents[3]).toBe(documents[3]);
    expect(next.productSheet!.products.map(row => row.name)).toEqual(['Apple', 'Bean', 'Corn']);
    const again = planPlacements(next, [], [{ key: 'x', line: 2, name: 'Apple Pie', code: 'a-1', files: [] }], new Map());
    expect(again[0]!.product).toEqual({ id: 'stem:a', name: 'Apple Pie', code: 'a-1' });
  });

  it('gives a photo the number of the product a list moves it to, and heals a stale code from another sheet product', () => {
    const in1 = { productFamily: { kind: 'family' as const, id: 'list:1', label: 'Vase' }, product: { sku: '4958' } };
    const stale = { productFamily: { kind: 'family' as const, id: 'list:2', label: 'Oil' }, product: { sku: '4958' } };
    const start = placeProducts(project([photo('1', 'a', in1), photo('2', 'b', { ...in1, product: { sku: 'OWN' } }), photo('3', 'c', stale)]),
      [{ product: { id: 'list:1', name: 'Vase', code: '4958' }, photoIds: [], earlierCode: null }, { product: { id: 'list:2', name: 'Oil', code: '4702' }, photoIds: [], earlierCode: null }]);
    const moved = placeProducts(start, [{ product: { id: 'list:2', name: 'Oil', code: '4702' }, photoIds: ['1', '2', '3'], earlierCode: '4702' }]);
    expect(moved.documents.map(ref => ref.product?.sku)).toEqual(['4702', 'OWN', '4702']);
  });

  it('marks saved products absent from a corrected list, reports them before import, and restores on undo', () => {
    const saved = [{ id: 'list:oil', name: 'Bath Oil', code: '4702' }, { id: 'list:vase', name: 'Vase', code: '4860' }];
    const start = placeProducts(project([photo('1', '4702-1'), photo('2', '4860-1')]),
      [{ product: saved[0]!, photoIds: ['1'], earlierCode: null }, { product: saved[1]!, photoIds: ['2'], earlierCode: null }]);
    const rows = productRows(start.documents, saved, []);
    const { products } = listedProducts(parseListTable('Number,Name\n4702,Bath Oil\n'), { code: 0, name: 1, variant: null, note: null, files: null }, true);
    expect(savedProductsNotInList(rows, planPlacements(start, rows, products, new Map([['1', 'code:4702']]))).map(row => row.id)).toEqual(['list:vase']);
    const after = placeProducts(start, planPlacements(start, rows, products, new Map([['1', 'code:4702']])), { markUnlisted: true });
    expect(productRows(after.documents, readProductSheet(after).products, []).map(row => [row.id, row.notInList])).toEqual([
      ['list:oil', false], ['list:vase', true],
    ]);
    const undone = undonePatch(after, 1, productPatch(start, after)).project!;
    expect(productRows(undone.documents, readProductSheet(undone).products, []).map(row => [row.id, row.notInList])).toEqual([
      ['list:oil', false], ['list:vase', false],
    ]);
  });

  it('empties what a new list left empty, keeps what it has no column for, and undoes in one step', () => {
    const saved = [
      { id: 'list:tray', name: 'Tray', code: 'P-1', variant: 'Walnut', note: '$51.80' }, { id: 'list:bowl', name: 'Bowl', code: 'P-2', variant: 'White', note: '$20' },
      { id: 'list:lamp', name: 'Lamp', code: 'P-3', variant: 'Black', note: '$30' },
    ];
    const start = placeProducts(project([photo('1', 'P-1'), photo('3', 'P-3')]),
      [{ product: saved[0]!, photoIds: ['1'], earlierCode: null }, { product: saved[1]!, photoIds: [], earlierCode: null }, { product: saved[2]!, photoIds: ['3'], earlierCode: null }]);
    const rows = productRows(start.documents, saved, []);
    const placed = (text: string) => {
      const table = parseListTable(text), { products } = listedProducts(table, guessListColumns(table).mapping, true);
      return planPlacements(start, rows, products, new Map([['1', products[0]!.key]]));
    };
    const plan = placed('Code,Name,Color,Note\nP-1,Tray,Walnut,\nP-2,Bowl,,$21\n,Lamp,Black,$30\n');
    const after = placeProducts(start, plan, { markUnlisted: true });
    expect(readProductSheet(after).products).toEqual([
      { id: 'list:tray', name: 'Tray', code: 'P-1', variant: 'Walnut' }, { id: 'list:bowl', name: 'Bowl', code: 'P-2', note: '$21' }, { id: 'list:lamp', name: 'Lamp', variant: 'Black', note: '$30' },
    ]);
    expect(valuesEmptiedByList(start, plan).map(entry => [entry.column, entry.product.name])).toEqual([['code', 'Lamp'], ['variant', 'Bowl'], ['note', 'Tray']]);
    expect(undonePatch(after, 1, productPatch(start, after)).project!.productSheet).toEqual(start.productSheet);
    // No column for them: name, color and note stay. An empty name in a name column gives way to the code.
    expect(placed('Code\nP-1\n')[0]!.product).toEqual(saved[0]);
    expect(valuesEmptiedByList(start, placed('Code\nP-1\n'))).toEqual([]);
    const unnamed = placed('Code,Name\nP-1,\nP-2,Bowl\n');
    expect(unnamed[0]!.product).toEqual({ ...saved[0], name: 'P-1' });
    expect(valuesEmptiedByList(start, unnamed).map(entry => [entry.column, entry.product.name])).toEqual([['name', 'Tray']]);
    // One row per photo with the price on a later row only is not an emptied price.
    expect(placed('Code,Name,Note\nP-1,Tray,\nP-1,Tray,$60\n')[0]!.product.note).toBe('$60');
  });

  it('keeps the note of a renumbered product when the list has no column for it, but never gives it to another product', () => {
    const vase = { id: 'list:vase', name: 'Vase', code: '0815', note: '$40' };
    const start = placeProducts(project([photo('1', 'IMG_1')]), [{ product: vase, photoIds: ['1'], earlierCode: null }]);
    const plan = (name: string) => planPlacements(start, productRows(start.documents, [vase], []), [{ key: 'k', line: 2, name, code: '815', files: [] }], new Map([['1', 'k']]));
    expect(plan('Vase')[0]!.product).toEqual({ ...vase, code: '815' });
    expect(plan('Jug')[0]!.product).toEqual({ id: 'list:vase', name: 'Jug', code: '815' });
    expect(valuesEmptiedByList(start, plan('Jug')).map(entry => entry.column)).toEqual(['note']);
  });

  it('finds a saved product again in a list without colors, unless two saved products share the name', () => {
    const lamp = { id: 'list:lamp', name: 'Lamp', variant: 'Black', note: '$30' };
    const imported = (saved: typeof lamp[]) => {
      const start = placeProducts(project(saved.map((_, at) => photo(at.toString(), `IMG_${at.toString()}`))), saved.map((product, at) => ({ product, photoIds: [at.toString()], earlierCode: null })));
      const rows = productRows(start.documents, saved, []);
      const { products } = listedProducts(parseListTable('Code,Name\nP-3,Lamp\n'), { code: 0, name: 1, variant: null, note: null, files: null }, true);
      const matches = matchPhotosToList(start.documents.map((ref, at) => ({ id: ref.id, title: ref.title, fileName: ref.title, rowId: saved[at]!.id, row: rows[at] })), products);
      const sure = matches.filter(match => match.sure).map(match => [match.photoId, match.options[0]!.key] as const);
      return { sure, product: planPlacements(start, rows, products, new Map(sure))[0]!.product };
    };
    expect(imported([lamp])).toEqual({ sure: [['0', 'code:p3']], product: { ...lamp, code: 'P-3' } });
    const two = imported([lamp, { ...lamp, id: 'list:lamp2', variant: 'White' }]);
    expect(two.sure).toEqual([]);
    expect(two.product.id).not.toMatch(/^list:lamp/u);
  });

  it('expands file-name ranges while leaving dates and SKU dashes alone', () => {
    const list = [
      'Number,Name,Files',
      '1001,Tray,IMG_5201-5204',
      '1002,Bowl,DSC0098-0100.jpg | IMG_5210-IMG_5211.JPG',
      '1003,Vase,4860-1.jpg | 2026-01-05.jpg | mb-1001.jpg',
    ].join('\n');
    const table = parseListTable(list);
    const { products } = listedProducts(table, guessListColumns(table).mapping, true);
    expect(products.map(product => product.files)).toEqual([
      ['IMG_5201', 'IMG_5202', 'IMG_5203', 'IMG_5204'],
      ['DSC0098.jpg', 'DSC0099.jpg', 'DSC0100.jpg', 'IMG_5210.JPG', 'IMG_5211.JPG'],
      ['4860-1.jpg', '2026-01-05.jpg', 'mb-1001.jpg'],
    ]);
  });

  it('includes Name in the project when saving a product list, and reads it back cleanly', () => {
    const docs = [photo('1', '4821-1', { source: { kind: 'reference', name: 'IMG_5201.JPG' } as never })];
    const rows = productRows(docs, [{ id: 'list:oil', name: 'Bath Oil', code: '4821', variant: 'Amber' }], [{ id: 'list:oil', label: 'Bath Oil', photos: docs }]);
    const csvRows = productListCsvRows(rows, DEFAULT_SHOTS, ref => (ref.source as { name?: string }).name);
    expect(csvRows[0]!.slice(0, 7)).toEqual(['Name', 'Code', 'Color', 'Note', 'Photos', 'Photo file names', 'Name in the project']);
    expect(csvRows[1]!.slice(0, 7)).toEqual(['Bath Oil', '4821', 'Amber', '', '1', 'IMG_5201.JPG', '4821-1']);
    const table = parseListTable(csvText(csvRows));
    expect(guessListColumns(table).mapping).toEqual({ name: 0, code: 1, variant: 2, note: 3, files: 5 });
  });

  it('asks when a corrected list gives a product another number, and keeps the product when the answer is yes', () => {
    const saved = [{ id: 'list:oil', name: 'Bath Oil', code: '4702' }, { id: 'list:candle', name: 'Candle', code: '4821' }, { id: 'list:mug', name: 'Mug', code: '0815' }, { id: 'list:lamp', name: 'Lamp', code: '4900' }, { id: 'list:vase', name: 'Vase', code: '50' }];
    const start = placeProducts(project(saved.map(({ code }) => photo(code, `${code}-1`))), saved.map(product => ({ product, photoIds: [product.code], earlierCode: null })));
    const rows = productRows(start.documents, saved, []);
    const photos = start.documents.map((ref, index) => ({ id: ref.id, title: ref.title, fileName: `IMG_${index.toString()}.JPG`, rowId: rows[index]!.id, row: rows[index] }));
    // Oil and Candle change places, a spreadsheet took Mug's leading zero, Lamp stays, Vase is gone.
    const { products } = listedProducts(parseListTable('Number,Name\n4821,Bath Oil\n4702,Candle\n815,Mug\n4900,Lamp\n51,Bowl\n'), { code: 0, name: 1, variant: null, note: null, files: null }, true);
    const matches = matchPhotosToList(photos, products);
    expect(matches.map(match => [match.photoId, match.sure, match.options.map(option => option.key)])).toEqual([
      ['4702', false, ['code:4821', 'code:4702']], ['4821', false, ['code:4702', 'code:4821']], ['0815', false, ['code:815']], ['4900', true, ['code:4900']],
    ]);
    const next = placeProducts(start, planPlacements(start, rows, products, new Map(matches.map(match => [match.photoId, match.options[0]!.key]))));
    const names = new Map(readProductSheet(next).products.map(product => [product.id, `${product.name} ${product.code!}`]));
    expect(next.documents.map(ref => [ref.product?.sku, ref.productFamily?.kind === 'family' && names.get(ref.productFamily.id)])).toEqual([
      ['4821', 'Bath Oil 4821'], ['4702', 'Candle 4702'], ['815', 'Mug 815'], ['4900', 'Lamp 4900'], ['50', 'Vase 50'],
    ]);
    expect(names.size).toBe(6);
  });

  it('writes cells a spreadsheet cannot run, and reads its own list back', () => {
    const text = csvText([['Name', 'Code'], ['=SUM(A1)', 'a"b,c'], ['Größe', '1']]);
    expect(text).toContain(`"'=SUM(A1)","a""b,c"`);
    expect(parseListTable(text).rows[2]).toEqual(['Größe', '1']);
    expect(listedProducts(parseListTable(text), guessListColumns(parseListTable(text)).mapping, true).products[0]!.name).toBe('=SUM(A1)');
  });
});

describe('photo names', () => {
  const documents = [photo('1', 'x', { shot: 'front' }), photo('2', 'y', { shot: 'front' }), photo('3', 'z'), photo('4', 'MB_Front_1')];
  const row = { id: 'stem:x', name: 'Box', code: 'MB', variant: null, note: null, saved: false, photos: documents.slice(0, 3) };

  it('numbers within a shot, drops an empty part, and finds clashes', () => {
    const plan = planPhotoNames([row], documents, DEFAULT_SHOTS, '{code}_{shot}_{n}');
    expect(plan.changes.map(change => change.after)).toEqual(['MB_Front_1', 'MB_Front_2', 'MB_1']);
    expect([...plan.clashes]).toEqual(['MB_Front_1']);
    expect(planPhotoNames([row], documents, DEFAULT_SHOTS, '{code} {shot}').clashes.size).toBe(1);
    expect(planPhotoNames([{ ...row, code: null }], documents, DEFAULT_SHOTS, '{code}_{n}').skipped).toHaveLength(3);
  });

  it('keeps every photo in its product and undoes in one step', () => {
    const before = project(documents.slice(0, 3));
    const { changes } = planPhotoNames([row], before.documents, DEFAULT_SHOTS, '{name} {n}');
    const after = renamePhotos(before, changes, [row]);
    expect(after.documents.map(ref => [ref.title, ref.productFamily?.kind === 'family' && ref.productFamily.id]))
      .toEqual([['Box 1', 'stem:x'], ['Box 2', 'stem:x'], ['Box 3', 'stem:x']]);
    expect(undonePatch(after, 1, productPatch(before, after)).project!.documents).toEqual(before.documents);
    expect(() => renamePhotos(after, changes, [row])).toThrow(/moved/u);
  });

  it('counts photos still named by an old number after renumbering or swapping', () => {
    const saved = [{ id: 'list:oil', name: 'Bath Oil', code: '4702' }, { id: 'list:candle', name: 'Candle', code: '4821' }, { id: 'list:mug', name: 'Mug', code: '0815' }, { id: 'list:lamp', name: 'Lamp', code: '4900' }];
    const before = placeProducts(project([
      photo('1', '4702-1'), photo('2', 'IMG_5201.JPG'), photo('3', '4821-1'), photo('4', '0815-1'), photo('5', '4900-1'),
    ]), [
      { product: saved[0]!, photoIds: ['1', '2'], earlierCode: null },
      { product: saved[1]!, photoIds: ['3'], earlierCode: null },
      { product: saved[2]!, photoIds: ['4'], earlierCode: null },
      { product: saved[3]!, photoIds: ['5'], earlierCode: null },
    ]);
    const rows = productRows(before.documents, saved, []);
    const { products } = listedProducts(parseListTable('Number,Name\n4821,Bath Oil\n4702,Candle\n815,Mug\n4900,Lamp\n'), { code: 0, name: 1, variant: null, note: null, files: null }, true);
    const chosen = new Map([['1', 'code:4821'], ['2', 'code:4821'], ['3', 'code:4702'], ['4', 'code:815'], ['5', 'code:4900']]);
    const after = placeProducts(before, planPlacements(before, rows, products, chosen), { markUnlisted: true });
    // Photos 1 (4702-1 -> 4821), 3 (4821-1 -> 4702) and 4 (0815-1 -> 815) still carry their old code; 2 is IMG_5201.JPG and 5 kept 4900.
    expect(countPhotosNamedByOldCode(before, after)).toBe(3);
  });

  it('remembers the last rename pattern', () => {
    localStorage.clear();
    expect(readSavedRenamePattern()).toBeNull();
    saveRenamePattern('{code}-{n}');
    expect(readSavedRenamePattern()).toBe('{code}-{n}');
    localStorage.clear();
  });
});
