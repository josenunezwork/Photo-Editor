import { expect, it } from 'vitest';

import { finds, H, photo, runHere, W } from '@/lib/automation/askDesk/linesHere.harness';
import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { openPng } from '@/lib/image/pngPixels';

import { heldIn, KEPT_LIST, lineFile, outName } from './keptNames';
import { KeptShelf, KeptShelfInFolder, withoutKeptNames, type KeptFolder } from './keptShelf';
import { isStandInAnswer } from './standIn';
import type { KitFolder } from './kit/folder';
import { keepFor } from './kit/keep';
import type { ProgramBoxResult } from './programBox';

const dot = (level: number, many = 4) => ({ width: many, height: 1, left: 0, top: 0, data: new Uint8ClampedArray(many * 4).fill(level) });
/** What a program keeps, as its kit writes it on the way out; from `standIn()` on it has a stand-in in hand. */
function keptBy(program: (keep: ReturnType<typeof keepFor>['keep'], standIn: () => void) => void): ProgramBoxResult[] {
  const results: ProgramBoxResult[] = [];
  let isStandingIn = false;
  program(keepFor({ names: [KEPT_LIST], results, print: () => undefined } as unknown as KitFolder, () => isStandingIn).keep, () => { isStandingIn = true; });
  return results;
}
/** One program with the commands of the box, over the photo of the desk's own tests: it reads the shelf, and what it keeps is taken in. */
async function ran<T extends KeptShelf>(shelf: T, program: string): Promise<T> {
  const caught: ProgramBoxResult[] = [], files = shelf.files((one) => { caught.push(one); }), given = photo();
  await runHere(`await handedBack(await (async () => {${program}\n})());`, ['a.jpg', ...files.names], (name) => (name === 'a.jpg' ? { ...given, data: new Uint8Array(given.data) } : files.read(name)), files.onResult);
  shelf.takeIn(caught);
  return shelf;
}
const withFound = <T extends KeptShelf>(shelf: T): T => { for (const [n, { cover }] of finds().entries()) shelf.layMask(`found${(n + 1).toString()}`, cover, { width: W, height: H }, 'a.jpg'); return shelf; };
const differing = (one: KeptShelf, other: KeptShelf): number => { const [a, b] = [one, other].map((shelf) => shelf.pictures.get('result')!.pixels.data); return a!.length === b!.length ? a!.reduce((many, value, at) => many + Number(value !== b![at]), 0) : Infinity; };
/** A folder in memory; a picture lies in it as the PNG it would be on a disk. */
function folderOf(files = new Map<string, Uint8Array>()): KeptFolder & { readonly files: Map<string, Uint8Array> } {
  return {
    files, names: () => [...files.keys()], read: (name) => files.get(name) ?? null, write: (name, bytes) => { files.set(name, bytes); }, remove: (name) => { files.delete(name); },
    png: {
      encode: ({ data, height, width }) => encodeRgba8PngFastBytes({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }),
      decode: (bytes) => { const { data, height, width } = openPng(bytes)(); return { width, height, data: new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength) }; },
    },
  };
}

it('takes in what was kept before a stand-in was handed out, and nothing after it, when the run does not come to its end', () => {
  const results = keptBy((keep, standIn) => { keep('sure', 1); keep('jar', dot(9)); standIn(); keep('sure', 5); keep('later', 2); keep('lid', dot(7)); });
  const spoilt = new KeptShelf(new LinesLeft()), whole = new KeptShelf(new LinesLeft());
  expect(spoilt.takeIn(results, true).names).toEqual(['sure', 'jar']);
  expect([[...spoilt.values], [...spoilt.pictures.keys()]]).toEqual([[['sure', 1]], ['jar']]);
  expect(whole.takeIn(results).names).toEqual(['sure', 'jar', 'later', 'lid']);
  expect(whole.values.get('sure')).toBe(5);
  expect([{ header: {} }, { header: { left: 0, top: 0 } }, { header: { step: 'k' } }, { header: { refused: 'no' } }].map(isStandInAnswer)).toEqual([true, true, false, false]);
});

it('lets nothing that a program kept, and nothing else that is called like it, be a result a person gets', () => {
  const shelf = new KeptShelf(new LinesLeft()), heard: ProgramBoxResult[] = [], files = shelf.files((one) => { heard.push(one); });
  const saved: ProgramBoxResult = { kind: 'picture', name: 'final-result.png', width: 2, height: 1, quality: null, bytes: new Uint8Array(8) }, list: ProgramBoxResult = { kind: 'file', name: 'list.csv', bytes: new Uint8Array(1) };
  const results: ProgramBoxResult[] = [...keptBy((keep) => { keep('result', dot(9)); }), { kind: 'file', name: outName(lineFile('ab'), 3, 'json'), bytes: new Uint8Array(9) }, saved, list, { kind: 'move', from: 'a.jpg', name: '~kept/a.jpg', bytes: new Uint8Array(0) }];
  expect(results.map(files.onResult)).toEqual([true, true, true, false, false, true]);
  expect(withoutKeptNames(results)).toEqual([saved, list]);
  expect([shelf.takeIn(heard).names, shelf.others.size, shelf.lines.names]).toEqual([['result'], 0, ['~kept/~line ab.json']]);
  // At a desk no result is a person's: all of them are taken, and a list lies among the others.
  const desk = new KeptShelf(new LinesLeft()), all: ProgramBoxResult[] = [], taking = desk.files((one) => { all.push(one); }, true);
  expect([results.map(taking.onResult).includes(false), desk.takeIn(all).names, [...desk.others.keys()]]).toEqual([false, ['result', 'list.csv'], ['list.csv']]);
  const next = shelf.files(() => undefined);
  expect(next.read('~kept/result.png')).toMatchObject({ width: 4, height: 1 });
  // A given file whose name ends like a kept one is still that file.
  expect(next.read('final-result.png')).toBeNull();
});

it('lets the oldest go when the pictures weigh too much, and never a result or what was just made', () => {
  const shelf = new KeptShelf(new LinesLeft(), undefined, 100);
  for (const name of ['a', 'result', 'b', 'c', 'a']) shelf.lay(name, dot(1, 10));
  shelf.lay('result', dot(1, 100));
  shelf.layMask('found1', new Uint8Array(1000), { width: 100, height: 10 }, 'a.jpg');
  expect(shelf.takeIn(keptBy((keep) => { keep('d', dot(2, 10)); }))).toEqual({ names: ['d'], gone: ['b'] });
  expect([...shelf.pictures.keys()]).toEqual(['c', 'a', 'result', 'found1', 'd']);
});

it('tells a mend the pictures last, the newest at the end, and nothing of what was only found', () => {
  const shelf = new KeptShelf(new LinesLeft());
  shelf.layMask('found1', new Uint8Array(4), { width: 4, height: 1 }, 'a.jpg');
  shelf.takeIn(keptBy((keep) => { keep('jar', dot(9)); keep('n', 1); keep('result', dot(7)); }));
  expect(shelf.told().map((line) => line.split(':')[0])).toEqual(['n', 'jar', 'result']);
});

it('reads back in another run what lay in its folder: the next program goes on from the picture with its line, and the values are there', async () => {
  const other = new Uint8Array([7]), folder = folderOf(new Map([['1.png', other]]));
  await ran(withFound(new KeptShelfInFolder(folder, new LinesLeft(), 'kit')), "keep('n', [1, 2]); return found[1].color('#2f8b46');");
  const again = await ran(new KeptShelfInFolder(folder, new LinesLeft(), 'kit'), "return kept('result').light(-0.5);");
  const whole = await ran(withFound(new KeptShelf(new LinesLeft())), "return found[1].color('#2f8b46').light(-0.5);");
  expect([differing(again, whole), again.values.get('n'), folder.files.get('1.png')]).toEqual([0, [1, 2], other]);
});

it('keeps its folder whole: a stop in the middle leaves it as its last list says, nothing there is written over, and a list of another kind is refused untouched', () => {
  const folder = folderOf();
  new KeptShelfInFolder(folder, new LinesLeft(), 'kit').lay('a', dot(3));
  const stopping: KeptFolder = { ...folder, write: (name, bytes) => { if (name === 'shelf.json') throw new Error('stopped'); folder.write(name, bytes); } };
  expect(() => new KeptShelfInFolder(stopping, new LinesLeft(), 'kit').lay('b', dot(4))).toThrow('stopped');
  const back = new KeptShelfInFolder(folder, new LinesLeft(), 'kit');
  expect([[...back.pictures.keys()], [...back.pictures.get('a')!.pixels.data]]).toEqual([['a'], Array<number>(16).fill(3)]);
  const before = new Map(folder.files);
  back.lay('c', dot(5));
  expect([...before].every(([name, bytes]) => name === 'shelf.json' || folder.files.get(name) === bytes)).toBe(true);
  expect(new KeptShelfInFolder(folder, new LinesLeft(), 'kit').pictures.get('c')!.pixels.data[0]).toBe(5);
  const unknown = folderOf(new Map([['shelf.json', new TextEncoder().encode('{"is":"creative-gates-kept-shelf","version":2}')], ['2.png', new Uint8Array(1)]]));
  expect(() => new KeptShelfInFolder(unknown, new LinesLeft(), 'kit')).toThrow('no shelf that can be read here');
  expect([...unknown.files.keys()]).toEqual(['shelf.json', '2.png']);
});

it('reads back no step of a photo tool, whose memory does not lie in the folder, and no state of a line that another kit wrote', () => {
  const folder = folderOf(), first = new KeptShelfInFolder(folder, new LinesLeft(), 'kit 1'), headOf = (state: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(state.subarray(4, 4 + new DataView(state.buffer, state.byteOffset).getUint32(0))));
  const head = new TextEncoder().encode(JSON.stringify({ said: ['darker'], on: { is: 'thing', facts: { left: 1 }, step: 'cut' }, photo: { width: 1, height: 1, step: 'cut' } })), state = new Uint8Array(4 + head.length + 3);
  new DataView(state.buffer).setUint32(0, head.length); state.set(head, 4); state.set([1, 2, 3], 4 + head.length);
  first.lines.take({ kind: 'file', name: outName(lineFile('ab'), 1, 'json'), bytes: state });
  first.lay('jar', dot(9), { facts: { left: 2, top: 3, step: 'cut', line: 'ab' }, isSeen: false });
  const back = new KeptShelfInFolder(folder, new LinesLeft(), 'kit 1'), read = back.lines.read('~kept/~line ab.json')!;
  expect([back.pictures.get('jar')!.facts, headOf(read), [...read.subarray(-3)]]).toEqual([{ left: 2, top: 3, line: 'ab' }, { said: ['darker'], on: { is: 'thing', facts: { left: 1 }, step: null }, photo: { width: 1, height: 1, step: null } }, [1, 2, 3]]);
  const later = new KeptShelfInFolder(folder, new LinesLeft(), 'kit 2');
  expect([[...later.pictures.keys()], later.lines.names]).toEqual([['jar'], []]);
});

it('tells the next program how heavy each thing on it is, and only that program', () => {
  const shelf = new KeptShelf(new LinesLeft());
  expect(heldIn(shelf.files(() => undefined).names).size).toBe(0);
  shelf.takeIn(keptBy((keep) => { keep('jar', dot(9, 100)); keep('n', [1, 2]); }));
  shelf.layMask('found1', new Uint8Array(1000), { width: 100, height: 10 }, 'a.jpg');
  const { names, read } = shelf.files(() => undefined), told = names.filter((name) => heldIn([name]).size > 0);
  expect([...heldIn(names)]).toEqual([['n', 40], ['jar', shelf.pictures.get('jar')!.pixels.data.byteLength], ['found1', 1000]]);
  expect([told.length, read(told[0]!)]).toEqual([1, null]);
});
