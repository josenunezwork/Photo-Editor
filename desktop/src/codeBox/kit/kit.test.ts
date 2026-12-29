import { beforeEach, expect, it } from 'vitest';
import { readPsd, writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';

import { packBoxFrame, readBoxFrame } from '../../../../src/lib/automation/generalImage/capability/programBox';

import { makeCommands } from './commands';
import { joinPsd, splitPsd, type LayerRecord } from './container';
import type { KitFolder } from './folder';
import type { Doc } from './kit';
import { areas, change, fill, measure, turn, type Picture } from './pictures';

const pixels = (color: string) => { const { data, height, width } = fill(20, 10, color); return { width, height, data }; };
const style = (name: string, g = 0) => ({ font: { name }, fontSize: 12, fillColor: { r: 0, g, b: 0 } });

/** Three layers, each with a block that no reader knows. */
function threeLayers(): Uint8Array<ArrayBuffer> {
  const children: PsdLayer[] = [
    { name: 'Ground', id: 1, left: 0, top: 0, imageData: pixels('#ffffff') },
    { name: 'Words', id: 2, left: 2, top: 2, imageData: pixels('#000000'), text: { text: 'New SALE 20%', transform: [1, 0, 0, 1, 2, 9], style: style('Helvetica'), styleRuns: [{ length: 4, style: style('Helvetica') }, { length: 8, style: style('Helvetica-Bold', 255) }] } },
    { name: 'Dot', id: 3, left: 5, top: 5, imageData: pixels('#ff0000') },
  ];
  const parts = splitPsd(writePsdUint8Array({ width: 40, height: 30, children, imageData: { width: 40, height: 30, data: fill(40, 30, '#ffffff').data } }, { noBackground: true }));
  parts.records = parts.records.map((record) => ({ ...record, blocks: [...record.blocks, { sig: '8BIM', key: 'zzQq', data: Uint8Array.of(1, 2, 3, 4), pad: 0 }] }));
  return new Uint8Array(joinPsd(parts));
}

interface Names { openFile(path?: string): Promise<Doc>; rename(from: string, to: string): void; savePicture(picture: Picture, path: string, how?: { quality?: number }): void; answer(what: unknown): void }
const before = threeLayers();
let folder: KitFolder, kit: Names, doc: Doc;
const savedAs = (name: string): Uint8Array => { const found = folder.results.find((one) => one.kind !== 'layer' && one.name === name); if (!found) throw new Error(`no ${name}`); return found.bytes; };
const recordsOf = (bytes: Uint8Array): readonly LayerRecord[] => splitPsd(bytes).records;

beforeEach(async () => {
  folder = {
    names: ['a.psd', 'b.jpg'], results: [], print: () => undefined, letters: () => null, read: (name) => Promise.resolve(name === 'a.psd' ? before.slice() : fill(4, 2, '#336699')),
    open: { name: 'open', width: 40, height: 30, layers: [{ id: 1, name: 'Photo', groups: ['Shop'], left: 0, top: 0, width: 20, height: 10, opacity: 1, visible: true }] },
    readLayer: () => Promise.resolve(new Uint8Array(fill(20, 10, '#00ff00').data)),
  };
  kit = makeCommands(folder).names as unknown as Names;
  doc = await kit.openFile('a.psd');
});

it('writes an unchanged file back byte for byte', () => {
  doc.saveCopy('same.psd');
  expect(savedAs('same.psd')).toEqual(before);
});

it('keeps every part of the layers it did not touch, known or not, and draws the finished picture anew', () => {
  doc.one('Dot').move({ left: 15 }).copy().remove();
  doc.one('Words').hidden = true;
  expect(doc.saveCopy('moved.psd').notes).toEqual([]);
  const old = recordsOf(before), now = recordsOf(savedAs('moved.psd'));
  expect(now[0]).toEqual(old[0]);
  expect(now[2]).toEqual({ ...old[2], rect: { left: 15, top: 5, right: 35, bottom: 15 } });
  const { data } = readPsd(savedAs('moved.psd'), { useImageData: true }).imageData!;
  expect([...data.slice((6 * 40 + 34) * 4, (6 * 40 + 34) * 4 + 3)]).toEqual([255, 0, 0]);
});

it('keeps the style of each word that stays, and says when one is lost and when the picture is old', () => {
  doc.one('Words').setText('Now\nSALE 30% today');
  expect(doc.saveCopy('words.psd').notes).toHaveLength(2);
  const { text } = readPsd(savedAs('words.psd'), { useImageData: true }).children![1]!;
  expect([text!.text, text!.styleRuns!.map(({ length, style: { font } }) => [length, font!.name])]).toEqual(['Now\nSALE 30% today', [[4, 'Helvetica'], [14, 'Helvetica-Bold']]]);
  doc.one('Words').setText('New');
  expect(doc.saveCopy('lost.psd').notes.some((note) => note.includes('style'))).toBe(true);
});

it('finds words by any of their colors, and changes one color only when told which', () => {
  expect(doc.find({ color: '#00ff00' }).map(({ name }) => name)).toEqual(['Words']);
  expect(() => doc.one('Words').setColor('#ff0000')).toThrow("from: '#000000'");
  expect(doc.one('Words').setColor('#ff0000', { from: '#00ff00' }).colors).toEqual(['#000000', '#ff0000']);
});

it('refuses numbers out of their range instead of bending them', () => {
  expect(() => { kit.savePicture(fill(2, 2, '#ffffff'), 'a.jpg', { quality: 0.9 }); }).toThrow('quality goes from 1 to 100');
  expect(() => doc.one('Dot').setEffects({ dropShadow: [{ opacity: 40 }] })).toThrow("dropShadow's opacity goes from 0 to 1");
  expect(() => turn(fill(2, 2, '#ffffff'), 45)).toThrow('90, 180 or 270');
  expect(folder.results).toEqual([]);
});

it('never saves over a file that was handed in', () => {
  expect(() => { kit.savePicture(fill(2, 2, '#ffffff'), 'B.jpg'); }).toThrow('stays as it is');
  kit.rename('b.jpg', 'c.jpg');
  kit.savePicture(fill(2, 2, '#ffffff'), 'b.jpg');
  expect(() => { kit.savePicture(fill(2, 2, '#ffffff'), 'c.jpg'); }).toThrow('two files cannot share it');
});

/** A program that ended: what it said, or why its names do not fit together. */
const ended = (names: readonly string[], program: (rename: Names['rename']) => void): string[] => {
  const own: KitFolder = { ...folder, names, results: [] }, { names: commands, said } = makeCommands(own);
  program((commands as unknown as Names).rename);
  said();
  return own.results.flatMap((one) => (one.kind === 'move' ? [`${one.from} > ${one.name}`] : []));
};

it('counts all renames together when the program has ended: chains, rings, capitals, folders, a name in between', () => {
  const three = ['1.jpg', '2.jpg', '3.jpg'];
  expect(ended(three, (rename) => { rename('1.jpg', '2.jpg'); rename('2.jpg', '3.jpg'); rename('3.jpg', '4.jpg'); })).toEqual(['1.jpg > 2.jpg', '2.jpg > 3.jpg', '3.jpg > 4.jpg']);
  expect(ended(three, (rename) => { rename('1.jpg', '2.jpg'); rename('2.jpg', '3.jpg'); rename('3.jpg', '1.jpg'); })).toHaveLength(3);
  expect(ended(three, (rename) => { rename('1.jpg', 'x.jpg'); rename('2.jpg', '1.jpg'); rename('x.jpg', '2.jpg'); })).toEqual(['2.jpg > 1.jpg', '1.jpg > 2.jpg']);
  expect(ended(three, (rename) => { rename('1.jpg', 'x.jpg'); rename('x.jpg', '1.jpg'); })).toEqual([]);
  expect(ended(['A.JPG', 'in/b.jpg'], (rename) => { rename('A.JPG', 'in/b.jpg'); rename('in/b.jpg', 'a.jpg'); })).toHaveLength(2);
  expect(ended(['A.JPG'], (rename) => { rename('A.JPG', 'a.jpg'); })).toEqual(['A.JPG > a.jpg']);
});

it('refuses two files of one name, and the name of a file that stays, and says what to do', () => {
  expect(() => ended(['1.jpg', '2.jpg'], (rename) => { rename('1.jpg', '2.jpg'); })).toThrow('Give those files another name in the same program, or take other names. They are: “2.jpg”');
  expect(() => ended(['1.jpg', '2.jpg'], (rename) => { rename('1.jpg', 'c.jpg'); rename('2.jpg', 'C.jpg'); })).toThrow('two files cannot share it');
  expect(() => ended(['1.jpg'], (rename) => { rename('1.jpg', '2.jpg'); rename('1.jpg', '3.jpg'); })).toThrow('name each file once');
  expect(() => ended(['old/1.jpg'], (rename) => { rename('old', 'new'); })).toThrow('is a folder');
});

it('gives only the new layers of the open picture back', async () => {
  const open = await kit.openFile();
  expect(open.list()).toContain('Shop');
  open.add(fill(3, 3, '#0000ff'), { name: 'New', left: 7, top: 8 });
  open.saveCopy();
  expect(folder.results).toMatchObject([{ kind: 'layer', name: 'New', left: 7, top: 8, width: 3, height: 3 }]);
});

it('says so when a program does not wait for a file', () => {
  expect(() => (kit.openFile('a.psd') as unknown as Doc).layers).toThrow('await openFile');
});

it('turns clockwise, and finds separate patches with their places', () => {
  const picture = change(fill(6, 4, '#ffffff'), (r, g, b, a, x, y) => ((x === 0 && y === 0) || (x > 3 && y > 1) ? [0, 0, 0, a] : [r, g, b, a]));
  const dark = (one: Picture) => areas(one, (r) => r < 128, { min: 1 }).map(({ left, pixels: count, top }) => [left, top, count]);
  expect(dark(picture)).toEqual([[4, 2, 4], [0, 0, 1]]);
  expect(dark(turn(picture, 90))).toEqual([[0, 4, 4], [3, 0, 1]]);
  expect(turn(turn(picture, 90), 270).data).toEqual(picture.data);
  expect(measure(picture).brightness).toBeCloseTo(19 / 24);
});

it('gives words another size around their center, as words, and a group with all that is in it', () => {
  const words = doc.one('Words'), { fontSize } = words, middle = (words.left + words.right) / 2;
  words.resize({ width: 10 });
  expect([words.kind, words.text, words.width, words.height, (words.left + words.right) / 2, words.fontSize]).toEqual(['text', 'New SALE 20%', 10, 5, middle, fontSize! / 2]);
  doc.group([words, doc.one('Dot')], 'Both').resize({ width: doc.one('Both').width * 2 });
  expect([words.width, doc.one('Dot').width]).toEqual([20, 40]);
  const { transform } = readPsd((doc.saveCopy('size.psd'), savedAs('size.psd')), { useImageData: true }).children!.at(-1)!.children![0]!.text!;
  expect(transform!.slice(0, 4)).toEqual([1, 0, 0, 1]);
  expect(() => words.resize({ width: 10, height: 10 })).toThrow('one of width, height or fontSize');
});

it('hands photos over where numbers of four bytes can be read in place', () => {
  for (const name of ['a', 'ab', 'abc', 'abcd', 'abcde']) expect(readBoxFrame(packBoxFrame({ name }, Uint8Array.of(1, 2, 3, 4))).payload.byteOffset % 8).toBe(0);
});

it('tells of a given file what the app says, and of a result that nobody knows it yet', async () => {
  const known = { bytes: 5, taken: null, width: 4, height: 2, kind: 'jpg' }, { fileFacts, savePicture } = makeCommands({ ...folder, facts: () => Promise.resolve(known) }).names as unknown as Names & { fileFacts(path: string): Promise<unknown> };
  expect(await fileFacts('B.jpg')).toEqual(known);
  savePicture(fill(4, 2, '#336699'), 'new.jpg');
  await expect(fileFacts('new.jpg')).rejects.toThrow('not known before');
  await expect(fileFacts('c.jpg')).rejects.toThrow('There is no file');
});
