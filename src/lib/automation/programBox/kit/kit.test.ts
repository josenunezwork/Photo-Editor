import { beforeEach, expect, it } from 'vitest';
import { readPsd, writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';

import { packBoxFrame, readBoxFrame } from '@/lib/automation/programBox/programBox';
import { sourceOf } from '@/lib/automation/programBox/manyNames';
import { signForPerson, signsOf } from '@/lib/automation/programBox/seenWords';

import { makeCommands } from './commands';
import { joinPsd, splitPsd, type LayerRecord } from './container';
import { groupDoubles, smallCopyOf } from './doubles';
import type { KitFolder } from './folder';
import { widen } from './ground';
import { smallOf, type Doc } from './kit';
import { row } from './layout';
import { showCameOut, showGiven, type LookTools } from './looks';
import { areas, change, cut, fill, measure, resize, turn, type Picture } from './pictures';
import * as own from './ownPlaces';
import { signsInFile, signsInWords } from './signs';
import { leftOverIn } from '@/lib/automation/programBox/leftOver';
import { arrange, isScene, things } from './things';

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

interface Names { openFile(path?: string): Promise<Doc>; newFile(size: { width: number; height: number }): Doc; rename(from: string, to: string): void; savePicture(picture: Picture, path: string, how?: { quality?: number }): void; answer(what: unknown): void }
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

it('gives a color to some of the words, and the others keep theirs', () => {
  const words = doc.one('Words');
  words.setColor('#cc0000', { on: 'SALE' });
  expect(words.colors).toContain('#cc0000');
  const { style, styleRuns } = readPsd(((): Uint8Array => { doc.saveCopy('c.psd'); return savedAs('c.psd'); })(), { skipLayerImageData: true, skipCompositeImageData: true }).children!.find(({ name }) => name === 'Words')!.text!;
  const red = (styleRuns ?? []).map(({ length, style: own }) => [length, Math.round((own.fillColor as { r?: number } | undefined)?.r ?? (style?.fillColor as { r?: number } | undefined)?.r ?? 0)]);
  expect(red.filter(([, r]) => r! > 150)).toEqual([[4, 204]]);
  expect(words.text).toBe('New SALE 20%');
  expect(() => words.setColor('#cc0000', { on: 'nothing' })).toThrow(/there once/u);
});

it('colors only the words that are named, and leaves the others in their style', () => {
  doc.one('Words').setColor('#ff0000', { on: 'w SALE' });
  doc.saveCopy('red.psd');
  const { styleRuns } = readPsd(savedAs('red.psd'), { useImageData: true }).children![1]!.text!;
  expect(styleRuns!.map(({ length, style: { fillColor, font } }) => [length, font!.name, Math.round((fillColor as { r: number }).r)])).toEqual([[2, 'Helvetica', 0], [2, 'Helvetica', 255], [4, 'Helvetica-Bold', 255], [4, 'Helvetica-Bold', 0]]);
  expect(() => doc.one('Words').setColor('#ff0000', { on: 'sale' })).toThrow('stands there once');
});

it('does not let a program take away what it has just made, together with the group around it', () => {
  const outer = doc.group([doc.one('Dot'), doc.one('Words')], 'Old');
  doc.saveCopy('grouped.psd');
  expect(() => outer.remove()).not.toThrow();
  const inner = doc.group([doc.one('Ground')], 'New'), around = doc.group([inner], 'Around');
  expect(() => around.remove()).toThrow(/“New” was made by this program/u);
  inner.put('above', around);
  around.remove();
  expect(doc.layers.map(({ name }) => name)).toEqual(['New']);
});

it('refuses numbers out of their range instead of bending them', () => {
  expect(() => { kit.savePicture(fill(2, 2, '#ffffff'), 'a.jpg', { quality: 0.9 }); }).toThrow('quality goes from 1 to 100');
  expect(() => doc.one('Dot').setEffects({ dropShadow: [{ opacity: 40 }] })).toThrow("dropShadow's opacity goes from 0 to 1");
  expect(() => turn(fill(2, 2, '#ffffff'), 500)).toThrow('degrees goes from -360 to 360');
  expect(folder.results).toEqual([]);
});

it('says what was handed over instead of a picture', () => {
  const take = (what: unknown) => () => cut(what as Picture);
  expect(take(Promise.resolve())).toThrow('put `await` before it');
  expect(take({ left: 0, top: 0, right: 2, bottom: 2 })).toThrow('cut(picture, box)');
  expect(take({ width: 2, height: 2, left: 0, top: 0, data: new Uint8ClampedArray(4) })).toThrow('2 × 2 × 4');
});

it('gives a sign of copies without a change, of new words nobody sees, of what runs off the page, and of a file that lost its layers', async () => {
  const same = [{ name: 'fixed-c3.psd', from: 'c3.psd' }], other = await kit.openFile('a.psd');
  expect(signsInWords({ same: [], made: 3, inFiles: [] })).toBe('');
  expect(signsInWords({ same, made: 3, inFiles: [] })).toMatch(/^Careful: .*fixed-c3\.psd \(from c3\.psd\)\. The person has these files already/u);
  expect(signsInWords({ same, made: 1, inFiles: [] })).toContain('`rename`');
  expect(signsInFile('new.psd', doc, other)).toEqual([]);
  other.one('Dot').move({ left: 30 });
  expect(signsInFile('new.psd', doc, other)).toEqual([expect.stringContaining('“Dot” by 10 pixels')]);
  other.group([other.one('Words')], 'Off').hidden = true;
  other.one('Words').setText('New words');
  other.one('Dot').remove();
  expect(signsInFile('new.psd', doc, other)).toEqual([expect.stringContaining('“Off/Words” cannot be seen'), expect.stringContaining('of 3 layers that were seen, new.psd has 1 left')]);
});

it('gives a sign when things that lay apart lie on each other, and when words that only Photoshop can draw will run off the page', async () => {
  const apart = kit.newFile({ width: 200, height: 100 }), other = kit.newFile({ width: 200, height: 100 });
  for (const [one, top] of [[apart, 60], [other, 12]] as const) { one.add(fill(40, 20, '#ff0000'), { name: 'Cup', left: 10, top: 10 }); one.add(fill(40, 20, '#0000ff'), { name: 'Jug', left: 12, top }); }
  expect(signsInFile('new.psd', apart, other)).toEqual([expect.stringMatching(/lie on each other now and did not before: .*Cup.*Jug|Jug.*Cup/u)]);
  other.one('Jug').clipping = true;
  expect(signsInFile('new.psd', apart, other)).toEqual([]);
  const long = await kit.openFile('a.psd');
  long.one('Words').setText('New SALE 20% off everything until the last day of the month');
  expect(signsInFile('new.psd', doc, long)).toEqual([expect.stringContaining('“Words” are too long for their place')]);
});

it('says when photos got no name and rows of the list went to none, and is silent when the names are not from the list', () => {
  const list = { name: 'list.csv', text: 'number,article\n1,Red Mug\n5,Blue Bag\n6,Pink Vase\n' }, named = [{ from: '001.jpg', name: 'red-mug.jpg' }];
  expect(leftOverIn(list, named, ['005.jpg', 'list.csv'])).toMatch(/^1 photo got no name from list\.csv \(005\.jpg\), and 2 rows of it went to no photo \(5,Blue Bag \| 6,Pink Vase\)/u);
  expect(leftOverIn(list, named, ['list.csv'])).toBeNull();
  expect(leftOverIn(list, named, ['005.jpg'], 'I left 005.jpg. There is no photo of the blue bag and the pink vase.')).toBeNull();
  expect(leftOverIn({ name: 'prices.csv', text: 'photo,price\n101,20\n102,30\n' }, [{ from: '101.jpg', name: 'cheap/101.jpg' }], ['102.jpg'])).toBeNull();
});

it('takes a picture saved under the name of a given photo as the result of that photo, beside it', () => {
  const own: KitFolder = { ...folder, names: ['a.jpg', 'a-new.jpg', 'sub/b.jpg'], results: [] }, { names: { savePicture } } = makeCommands(own) as unknown as { names: Names }, save = (name: string): void => { savePicture(fill(2, 2, '#ffffff'), name); };
  save('A.jpg'); save('sub/b.jpg');
  expect(own.results.map((one) => one.name)).toEqual(['A-new-2.jpg', 'sub/b-new.jpg']);
  expect(own.results.map(({ name }) => sourceOf(name, ['a.jpg', 'sub/b.jpg']))).toEqual(['a.jpg', 'sub/b.jpg']);
  expect(() => { save('a.jpg'); }).toThrow('has made “a.jpg” before');
});

it('never saves over a file that was handed in', () => {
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

it('hands a new layer over as it looks: its mask in the picture, opacity and blend mode beside it', async () => {
  const open = await kit.openFile(), half = fill(4, 2, '#000000');
  for (const at of [0, 1, 4, 5]) half.data.set([255, 255, 255, 255], at * 4);
  const mark = open.add(fill(4, 2, '#ff0000'), { name: 'Mark', left: 0, top: 0 });
  mark.setMask(half); mark.opacity = 0.25; mark.blendMode = 'multiply';
  open.saveCopy();
  expect(folder.results).toMatchObject([{ kind: 'layer', name: 'Mark', opacity: 0.25, blendMode: 'multiply' }]);
  expect([...folder.results[0]!.bytes].filter((_, at) => at % 4 === 3)).toEqual([255, 255, 0, 0, 255, 255, 0, 0]);
  const glow = open.add(fill(4, 2, '#ff0000'), { name: 'Glow', left: 8, top: 8 });
  glow.setEffects({ dropShadow: [{ opacity: 0.5, size: { units: 'Pixels', value: 2 } }] });
  expect(() => open.saveCopy()).toThrow(/“Glow”: it has layer effects/u);
});

it.each<[string, (open: Doc) => void]>([
  ['hidden', open => { open.one('Photo').hidden = true; }],
  ['moved', open => { open.one('Photo').move({ left: 20 }); }],
  ['taken away', open => { open.one('Photo').remove(); open.add(fill(2, 2, '#0000ff'), { name: 'Dot', left: 30, top: 20 }); }],
  ['made clearer', open => { open.one('Photo').opacity = 0.3; }],

  ['covered by a new layer that should lie below it', open => { open.add(fill(20, 10, '#0000ff'), { name: 'Ground', left: 0, top: 0 }).put('bottom'); }],
])('refuses when the open picture would not look like it, because something there is %s', async (_what, change) => {
  const open = await kit.openFile();
  change(open);
  expect(() => open.saveCopy()).toThrow(/what is there stays as it is/u);
  expect(folder.results).toEqual([]);
});

it('refuses a layer moved by only a little: a tag that stands there twice, ten pixels apart, is no soft edge', async () => {
  const size = { width: 300, height: 100 };
  Object.assign(folder, { open: { name: 'mug', ...size, layers: [{ id: 1, name: 'Tag', groups: [], left: 0, top: 0, ...size, opacity: 1, visible: true }] } });
  const tag = fill(300, 100, '#ffffff'); tag.data.fill(0);
  for (let y = 10; y < 90; y += 1) tag.data.fill(255, (y * 300 + 20) * 4, (y * 300 + 260) * 4);
  Object.assign(folder, { readLayer: () => Promise.resolve(new Uint8Array(tag.data)) });
  const open = await kit.openFile();
  open.one('Tag').move({ left: 4 });
  expect(() => open.saveCopy()).toThrow(/what is there stays as it is/u);
});

it('lays a changed layer over the old one when it covers it', async () => {
  const open = await kit.openFile(), photo = open.one('Photo');
  photo.setPicture(change(photo.picture(), () => [9, 9, 9, 255]));
  open.saveCopy();
  expect(folder.results).toMatchObject([{ kind: 'layer', name: 'Photo', opacity: 1, blendMode: 'normal', width: 20 }]);
});

it('says so when a program does not wait for a file', () => {
  expect(() => (kit.openFile('a.psd') as unknown as Doc).layers).toThrow('await openFile');
});

it('goes on with even ground past the edges, and refuses an edge that a thing reaches', () => {
  // Light that falls off to the right, with grain, and a dark thing in the middle.
  const ground = change(fill(200, 120, '#ffffff'), (_r, _g, _b, a, x, y) => { const light = 230 - x / 5 + (x * 7 + y * 13) % 5; return [light, light, light - 6, a]; });
  const photo = change(ground, (r, g, b, a, x, y) => (x > 80 && x < 120 && y > 40 && y < 80 ? [20, 20, 20, a] : [r, g, b, a]));
  const wide = widen(photo, { left: 60, bottom: 40 }), at = (x: number, y: number): number => wide.data[((y - wide.top) * wide.width + x - wide.left) * 4]!;
  expect([wide.width, wide.height, wide.left, wide.top]).toEqual([260, 160, -60, 0]);
  expect([at(100, 60), at(5, 5), at(199, 119)]).toEqual([20, photo.data[(5 * 200 + 5) * 4], photo.data[(119 * 200 + 199) * 4]]);
  for (const [x, y] of [[-1, 60], [-60, 10], [-30, 150]] as const) expect(Math.abs(at(x, y) - (232 - x / 5))).toBeLessThan(6);
  for (const x of [10, 190]) expect(Math.abs(at(x, 155) - (232 - x / 5))).toBeLessThan(10);
  // A thing near the edge does not come again beside the photo.
  const near = widen(change(ground, (r, g, b, a, x, y) => (x > 25 && x < 60 && y > 40 && y < 80 ? [20, 20, 20, a] : [r, g, b, a])), { left: 60 });
  expect(measure(cut(near, { left: -60, top: 0, right: 0, bottom: 120 })).brightness).toBeGreaterThan(0.88);
  expect(areas(cut(near, { left: -60, top: 0, right: 0, bottom: 120 }), r => r < 215)).toEqual([]);
  expect(() => widen(change(photo, (r, g, b, a, x, y) => (y > 90 && x > 90 && x < 130 ? [20, 20, 20, a] : [r, g, b, a])), { bottom: 40 })).toThrow('Something reaches the bottom edge');
});

it('goes on with one flat color as it is, also beside a shadow that has died out at the edge', () => {
  const photo = change(fill(300, 200, '#efe9df'), (r, g, b, a, x, y) => { const far = Math.min(1, x / 90), dark = 1 - 0.2 * far * far * (3 - 2 * far) * Math.max(0, 1 - Math.abs(y - 140) / 40); return [r * dark, g * dark, b * dark, a]; });
  const beside = cut(widen(photo, { left: 120 }), { left: -120, top: 0, right: -1, bottom: 200 });
  let off = 0;
  for (let p = 0; p < beside.data.length; p += 4) off = Math.max(off, Math.abs(beside.data[p]! - 0xef), Math.abs(beside.data[p + 2]! - 0xdf));
  expect(off).toBeLessThanOrEqual(3);
});

it('turns clockwise, and finds separate patches with their places', () => {
  const picture = change(fill(6, 4, '#ffffff'), (r, g, b, a, x, y) => ((x === 0 && y === 0) || (x > 3 && y > 1) ? [0, 0, 0, a] : [r, g, b, a]));
  const dark = (one: Picture) => areas(one, (r) => r < 128, { min: 1 }).map(({ left, pixels: count, top }) => [left, top, count]);
  expect(dark(picture)).toEqual([[4, 2, 4], [0, 0, 1]]);
  expect(dark(turn(picture, 90))).toEqual([[0, 4, 4], [3, 0, 1]]);
  expect(turn(turn(picture, 90), 270).data).toEqual(picture.data);
  // A photo that came with a message starts at any byte.
  const odd = new Uint8ClampedArray(picture.data.length + 1);
  odd.set(picture.data, 1);
  expect(turn({ ...picture, data: odd.subarray(1) }, 180).data).toEqual(turn(picture, 180).data);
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
  const known = { bytes: 5, width: 4, height: 2, kind: 'jpg' }, { fileFacts, savePicture } = makeCommands({ ...folder, facts: () => Promise.resolve(known) }).names as unknown as Names & { fileFacts(path: string): Promise<{ readonly taken?: unknown }> };
  expect(await fileFacts('B.jpg')).toEqual(known);
  // A program kept from before sorts by it, and would number the files as they come.
  await expect(fileFacts('B.jpg').then(({ taken }) => taken)).rejects.toThrow('stays on the Mac');
  savePicture(fill(4, 2, '#336699'), 'new.jpg');
  await expect(fileFacts('new.jpg')).rejects.toThrow('not known before');
  await expect(fileFacts('c.jpg')).rejects.toThrow('There is no file');
});

/** A lit ground, and boxes on it that throw a soft shadow down to the right. */
function photoOf(boxes: readonly (readonly [left: number, top: number, width: number, height: number, color: string])[], width = 400, height = 200): Picture {
  const light = change(fill(width, height, '#ffffff'), (_r, _g, _b, _a, x, y) => {
    const dark = boxes.reduce((most, [left, top, w, h]) => { const off = Math.hypot(Math.max(left + 8 - x, 0, x - left - w - 8), Math.max(top + 8 - y, 0, y - top - h - 8)); return Math.max(most, 0.25 * Math.max(0, 1 - off / 24)); }, 0);
    return [220, 214, 206].map((value) => (value - x / 20 - y / 20) * (1 - dark));
  });
  return change(light, (r, g, b, _a, x, y) => { const on = [...boxes].reverse().find(([left, top, w, h]) => x >= left && y >= top && x < left + w && y < top + h); return on ? [1, 3, 5].map((at) => Number.parseInt(on[4].slice(at, at + 2), 16)) : [r, g, b]; });
}

it('finds things without their shadows, a gray one on a gray ground too, and the clasp on a bag', () => {
  const all = things(photoOf([[40, 60, 60, 80, '#a03030'], [170, 50, 70, 90, '#8a8884'], [300, 60, 60, 80, '#305090'], [315, 85, 26, 26, '#e0c060']]));
  expect(all.map(({ number, parts }) => [number, parts.length])).toEqual([[1, 0], [2, 0], [3, 1]]);
  for (const [index, left, top, right, bottom] of [[0, 40, 60, 100, 140], [1, 170, 50, 240, 140], [2, 300, 60, 360, 140]] as const) for (const [side, value] of Object.entries({ left, top, right, bottom })) expect(Math.abs(all[index]![side as 'left'] - value)).toBeLessThanOrEqual(2);
  expect(measure(all[0]!.picture).color).toBe('#a03030');
  const { bottom, left, right, top } = all[1]!;
  expect(all[1]!.box).toEqual({ left, top, right, bottom }); expect(JSON.stringify(all[1])).not.toContain('box');
});

it('puts things in a new order: each keeps its colors, its row and its shadow, and the ground its light', () => {
  const photo = photoOf([[40, 60, 60, 80, '#a03030'], [170, 60, 60, 80, '#e0d8c0'], [300, 60, 60, 80, '#305090']]), [red, cream, blue] = things(photo), now = arrange(photo, [blue!, red!, cream!]);
  expect([70, 200, 330].map((x) => measure(cut(now, { left: x - 5, top: 95, right: x + 5, bottom: 105 })).color)).toEqual(['#305090', '#a03030', '#e0d8c0']);
  const at = (picture: Picture, x: number, y: number): number => picture.data[(y * 400 + x) * 4]!;
  for (const [x, y] of [[135, 20], [70, 190], [265, 20]] as const) expect(Math.abs(at(now, x, y) - at(photo, x, y))).toBeLessThanOrEqual(3);
  expect(at(now, 200, 145)).toBeLessThan(at(photo, 200, 20) - 30);
  expect(isScene(photo, things(photo))).toBe(false);
});

it('gives a frame to another photo: same margins, same width of its border', () => {
  const sheet = kit.newFile({ width: 200, height: 100 }), first = sheet.add(fill(40, 30, '#336699'), { name: 'One', left: 10, top: 10 }), other = sheet.add(fill(80, 60, '#993366'), { name: 'Two', left: 100, top: 20 });
  const frame = sheet.add(change(fill(48, 38, '#885522'), (r, g, b, _a, x, y) => [r, g, b, x < 4 || y < 4 || x > 43 || y > 33 ? 255 : 0]), { name: 'Frame', left: 6, top: 6 }), made = frame.copyFor(other, { as: first }), { data, width } = made.picture();
  expect([made.left, made.top, made.width, made.height]).toEqual([96, 16, 88, 68]);
  expect([3, 4, 83, 84].map((x) => data[(34 * width + x) * 4 + 3])).toEqual([255, 0, 0, 255]);
  expect(sheet.layers.map(({ name }) => name)).toEqual(['Frame', 'Frame', 'Two', 'One']);
  expect(row([fill(4, 4, '#ff0000'), fill(6, 2, '#00ff00')], { gap: 2 })).toMatchObject({ width: 12, height: 4 });
});

it('draws changed words anew only when it can draw the old ones as the file shows them', async () => {
  // Every letter a bar as wide as its place in the alphabet.
  const bars = (text: string, size: number): Picture => change(fill(400, size * 2, '#000000'), (_r, _g, _b, _a, x, y) => { let from = size; for (const letter of text) { const wide = letter.charCodeAt(0) - 46; if (x >= from && x < from + wide) return [0, 0, 0, y >= 4 && y < 4 + size ? 255 : 0]; from += wide + 3; } return [0, 0, 0, 0]; });
  const words = cut(bars('000', 30)), file = new Uint8Array(writePsdUint8Array({ width: 200, height: 60, children: [{ name: 'Number', left: 50, top: 10, imageData: words, text: { text: '000', transform: [1, 0, 0, 1, 50, 40], style: { font: { name: 'ArialMT' }, fontSize: 30, fillColor: { r: 0, g: 0, b: 0 } }, paragraphStyle: { justification: 'right' } } }] }, { noBackground: true }));
  const { right } = { right: 50 + words.width };
  for (const isSame of [true, false]) {
    folder = { ...folder, results: [], read: () => Promise.resolve(file.slice()), letters: (text, { font, size }) => (font === 'Arial' ? bars(isSame ? text : `${text}zz`, size) : null) };
    const ticket = await (makeCommands(folder).names as unknown as Names).openFile('a.psd'), layer = ticket.one('Number').setText('019');
    expect(layer.right).toBe(right);
    expect(layer.width === words.width).toBe(!isSame);
    expect(ticket.saveCopy('b.psd').notes.some((note) => note.includes('until Photoshop'))).toBe(!isSame);
  }
});

it('counts places in a part from its own corner, whatever was done to it, and still knows where on the canvas it came from', () => {
  const photo = own.change(fill(100, 100, '#ffffff'), (r, g, b, _a, x, y) => (x >= 60 && x < 80 && y >= 60 && y < 80 ? [255, 0, 0] : [r, g, b])), part = own.cut(photo, { left: 60, top: 60, right: 80, bottom: 80 }), big = resize(part, { width: 40 });
  const round = own.cut(big, { left: 0, top: 0, right: 40, bottom: 40 }, { round: 'inside' });
  expect(own.measure(round)).toMatchObject({ box: { left: 0, top: 0, right: 40, bottom: 40 }, color: '#ff0000' });
  expect(own.change(big, (r, g, b, _a, x, y) => [r, g, b, Math.hypot(x - 20, y - 20) < 20 ? 255 : 0])).toMatchObject({ left: 60, top: 60 });
  expect(() => own.cut(part, { left: 60, top: 60, right: 80, bottom: 80 })).toThrow(/20 by 20/u);
  const { data } = own.inset(photo, { left: 60, top: 60, right: 80, bottom: 80 }, { round: true, at: 'bottom left' });
  // Red in the middle of the circle, its corner still inside, and nothing outside the circle.
  expect([[34, 66], [16, 48], [5, 41]].map(([x, y]) => data[(y! * 100 + x!) * 4 + 1])).toEqual([0, 0, 255]);
  expect(() => own.change(part, () => [0, 0, 0, 0])).toThrow(/x goes from 0 to 19/u);
});

it('shows a white logo on a ground where it is seen, and tells it apart from the photo beside it', async () => {
  const printed: string[] = [], sheets: Picture[] = [], logo = own.change(fill(40, 30, '#ffffff'), (r, g, b, _a, x) => [r, g, b, x < 20 ? 255 : 0]), none = (): Promise<never> => Promise.reject(new Error('none'));
  await showGiven({ names: ['bag.jpg', 'logo.png'], openFile: none, readText: none, readPicture: (name: string) => Promise.resolve(name === 'logo.png' ? logo : fill(40, 30, '#336699')), print: (line: string) => { printed.push(line); }, savePicture: (picture: Picture) => { sheets.push(picture); } } as unknown as LookTools, { each: true });
  expect(printed.join('\n')).toMatch(/bag\.jpg: photo, picture 1[\s\S]*logo\.png: a logo or a cut out thing, clear around it, picture 2/u);
  expect(sheets[1]!.data[0]! - sheets[1]!.data[30 * 4]!).toBeGreaterThan(100);
});

it('tells signs to the end and never cuts them off, says what is cut off, and fits into what the box prints', async () => {
  const printed: string[] = [], sheets: string[] = [], told: string[] = [], photo = fill(40, 30, '#336699'), list = Array.from({ length: 900 }, (_, line) => `${line.toString()},a row of a list`).join('\n');
  const tools: LookTools = { names: ['a.csv', 'b.csv', 'c.csv'], openFile: () => Promise.reject(new Error('none')), readPicture: () => Promise.resolve(photo), readText: () => Promise.resolve(list), print: (line) => { printed.push(line); }, savePicture: (_picture, name) => { sheets.push(name); }, saveFile: (text) => { told.push(text); } };
  await showGiven(tools);
  expect(printed.join('\n').length).toBeLessThan(8_000);
  expect(printed.join('\n')).toContain('only the first 60 of 900 lines; readText gives all');
  printed.length = 0;
  await showCameOut(tools, Array.from({ length: 200 }, (_, n) => ({ name: `${n.toString()}.png`, now: `now/${n.toString()}.png`, before: 'before/a.png', from: 'a.png' })));
  expect(printed.join('\n').length).toBeLessThan(8_000);
  expect(printed.at(-1)).toMatch(/^Careful: nothing at all is changed in 0\.png \(from a\.png\)/u);
  expect(sheets).toEqual(['1 the first ones.jpg', '2 the others.jpg']);
});

it('shows every one of many photos with its number, up to five sheets, and names the ones it did not show', async () => {
  const printed: string[] = [], sheets: Picture[] = [], told: string[] = [], photo = fill(40, 30, '#336699'), list = ['code,price', ...Array.from({ length: 90 }, (_, line) => `WT-${(line + 100).toString()},${line === 70 ? '' : '4.50'}`)].join('\n');
  const tools = (count: number): LookTools => ({ names: [...Array.from({ length: count }, (_, n) => `shelf ${(n + 1).toString()}.jpg`), 'prices.csv'], openFile: () => Promise.reject(new Error('none')), readPicture: () => Promise.resolve(photo), readText: () => Promise.resolve(list), print: (line) => { printed.push(line); }, savePicture: (picture) => { sheets.push(picture); }, saveFile: (text) => { told.push(text); } });
  await showGiven(tools(57));
  expect(sheets).toHaveLength(2);
  expect(told[0]).toContain('It is the number in the name of its file');
  expect(told[0]).toContain('57 shelf 57.jpg 40 × 30');
  expect(printed.join('\n')).toContain('price: empty in 1 rows');
  sheets.length = 0; printed.length = 0;
  await showGiven(tools(230));
  expect(sheets).toHaveLength(5);
  expect(printed.join('\n')).toContain('On no sheet, so you have not seen them (30): shelf 201.jpg');
});

it('tells a writer that only Photoshop can draw the new words, so that it does not put a picture in their place', async () => {
  const printed: string[] = [], note = '“Dish 1”: the words are changed, but the file still shows the old ones until Photoshop opens it and updates the text.';
  const tools: LookTools = { names: [], openFile: () => Promise.reject(new Error('none')), readPicture: () => Promise.resolve(fill(4, 4, '#ffffff')), readText: () => Promise.resolve(''), print: (line) => { printed.push(line); }, savePicture: () => undefined, saveFile: () => undefined };
  await showCameOut(tools, [{ name: 'menu-new.png', now: 'now/0.png', before: null, from: null, notes: [note] }]);
  expect(printed[0]).toContain('The new words of “Dish 1” are in the file, but only Photoshop can draw them');
});

it('gives a sign when nothing of the new layers can be seen on the open photo, and none when one shows', async () => {
  const told = async (left: number): Promise<string> => {
    const lines: string[] = [], pictures: Record<string, Picture> = { 'before/open.png': fill(100, 80, '#dddddd'), 'now/layer.png': fill(200, 160, '#aa0000') };
    const open = kit.newFile({ width: 100, height: 80 }); open.add(pictures['before/open.png']!, { name: 'Open', left: 0, top: 0 });
    const tools: LookTools = { names: [], readText: () => Promise.reject(new Error('none')), saveFile: () => undefined, readPicture: (name) => Promise.resolve(pictures[name]!), openFile: () => Promise.resolve(open), print: (line) => { lines.push(line); }, savePicture: () => undefined };
    await showCameOut(tools, [{ name: 'The open picture with “Price”', from: null, now: '', before: 'before/open.png', of: 200, layers: [{ now: 'now/layer.png', left, top: 0, width: 200, opacity: 1, blendMode: 'normal' }] }]);
    return lines.join('\n');
  };
  expect(signsOf(await told(400)).map(signForPerson)).toEqual(['The open photo looks as it did before: nothing of the new layers can be seen.']);
  expect(signsOf(await told(150))).toEqual([]);
});

it('knows a photo that was made smaller, and not one that only looks alike', () => {
  const photo = change(fill(900, 600, '#808080'), (_r, _g, _b, a, x, y) => [x / 4, Math.floor(x / 90) % 2 * 200, Math.floor(y / 40) * 16, a]);
  const alike = change(photo, (r, g, b, a, x, y) => (Math.hypot(x - 450, y - 300) < 60 ? [255, 255, 255, a] : [r, g, b, a]));
  expect(groupDoubles([smallCopyOf('small', resize(photo, { width: 410 })), smallCopyOf('alike', alike), smallCopyOf('large', photo), smallCopyOf('tiny', resize(photo, { width: 130 }))])).toEqual([['large', 'small', 'tiny']]);
});

it('lets no slip of a program reach words, a name or a file, unless the files say it themselves', async () => {
  type Own = Names & { saveFile(text: string, name: string): void; readText(name: string): Promise<string> };
  const { saveFile } = kit as Own;
  for (const slip of [() => { kit.answer({ say: `It is set in ${String(undefined)}.` }); }, () => { kit.answer({ say: 'Two fonts.', value: [String({})] }); }, () => { kit.rename('b.jpg', 'undefined-b.jpg'); }, () => { saveFile('sum\nNaN', 'sum.csv'); }, () => { doc.one('Words').setText('€NaN'); }]) expect(slip).toThrow(/would stand in/u);
  const own = makeCommands({ ...folder, names: ['sizes.csv'], results: [], read: () => Promise.resolve(new TextEncoder().encode('size\nNaN') as Uint8Array<ArrayBuffer>) }).names as unknown as Own;
  own.saveFile(await own.readText('sizes.csv'), 'again.csv');
  expect(() => { own.answer({ say: 'One size is NaN.' }); }).not.toThrow();
});

it('takes no table for the bare answer: it has to be a file that the person gets', () => {
  const table = 'article,view\n201,back\n204,detail', { saveFile } = kit as Names & { saveFile(text: string, name: string): void };
  expect(() => { kit.answer({ say: 'Two photos are missing.', value: table }); }).toThrow(/no file was saved/u);
  saveFile(table, 'missing.csv');
  expect(() => { kit.answer({ say: 'Two photos are missing.', value: table }); }).not.toThrow();
});

it('gives the photos alone, too, without the lists and the Photoshop files', () => {
  const { files } = makeCommands({ ...folder, names: ['a.psd', 'b.jpg', 'list.csv', 'c/d.PNG'] }).names as unknown as { files: readonly string[] & { photos: readonly string[] } };
  expect([[...files], [...files.photos], JSON.stringify(files)]).toEqual([['a.psd', 'b.jpg', 'list.csv', 'c/d.PNG'], ['b.jpg', 'c/d.PNG'], '["a.psd","b.jpg","list.csv","c/d.PNG"]']);
});

it('keeps the pixels of a layer apart from those of the program, and saves them as they were laid', () => {
  const file = kit.newFile({ width: 30, height: 20 }), mine = fill(12, 8, '#3060a0');
  const laid = file.add(mine, { name: 'mine', left: 3, top: 2 }), before = file.draw();
  mine.data.fill(9);
  laid.picture().data.fill(9);
  expect(file.draw()).toEqual(before);
  file.saveCopy('laid.psd');
  const saved = readPsd(savedAs('laid.psd'), { useImageData: true, skipCompositeImageData: true, skipThumbnail: true }).children![0]!;
  expect([saved.left, saved.top, saved.right, saved.bottom, [...saved.imageData!.data.slice(0, 4)]]).toEqual([3, 2, 15, 10, [48, 96, 160, 255]]);
  // Packed by then, it is still the same layer.
  expect(file.draw()).toEqual(before);
});

it('makes one small copy of a picture for all who ask, and a smaller one of that', () => {
  const picture = fill(1000, 800, '#336699'), first = smallOf(picture, 400), smaller = smallOf({ ...picture }, 100);
  expect([smallOf({ ...picture }, 400) === first, first.width, first.height, smaller.width, [...smaller.data.subarray(0, 4)]]).toEqual([true, 400, 320, 100, [0x33, 0x66, 0x99, 255]]);
});
