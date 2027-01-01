import { expect, it, vi } from 'vitest';

import type { FoundThing } from '@/lib/automation/askDesk/found';
import type { Pixels } from '@/lib/automation/askChain/types';
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { promptFor } from '@/lib/automation/program/programTask';

import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import { lineFile, outName } from '@/lib/automation/programBox/keptNames';
import { KeptShelf } from '@/lib/automation/programBox/keptShelf';

import { foundFirst } from './foundFirst';

const W = 1280, H = 960, isIn = (p: number): boolean => { const x = p % W, y = Math.floor(p / W); return x >= 200 && x < 600 && y >= 300 && y < 700; };
const photo = (clear = 0): Pixels => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) { data.set(isIn(p) ? [40, 60, 160] : [220, 220, 216], p * 4); if (p < W * H * clear) data[p * 4 + 3] = 0; } return { width: W, height: H, data }; };
const cover = Uint8Array.from({ length: W * H }, (_, p) => (isIn(p) ? 255 : 0)), thing: FoundThing = { cover, box: { left: 200, top: 300, right: 600, bottom: 700 }, partOf: null, isThin: false, color: '#283ca0' };
const signal = new AbortController().signal, things = vi.fn(() => Promise.resolve([thing]));

it('one photo is looked over before the first question, a logo beside it is none; two photos and a list are left as they were', async () => {
  const all: Record<string, Pixels> = { 'logo.png': photo(0.4), 'mug.jpg': photo(), 'cup.jpg': photo() }, ask = (files: readonly string[]) => foundFirst({ files, photo: (name) => Promise.resolve(all[name] ?? null), things, signal });
  const { first } = await ask(['logo.png', 'mug.jpg']);
  // Places are told as they are read off the small picture.
  expect(first!.words).toMatch(/^found\[1\]: a thing by itself, [a-z ]+ #283ca0, inside \[100, 150, 300, 350\]$/u);
  expect(first!.kept.names).toEqual(['~kept/found1.json', '~kept/found1.png']);
  const not = { first: null, trouble: '' };
  expect([await ask(['mug.jpg', 'cup.jpg']), await ask(['mug.jpg', 'list.csv']), await ask(['menu.psd'])]).toEqual([not, not, not]);
  expect(things).toHaveBeenCalledTimes(1);
});

it('a line takes a find by its number, in the photo it stands in, and the prompt says which picture shows the numbers', async () => {
  const first = (await foundFirst({ files: ['logo.png', 'mug.jpg'], photo: (name) => Promise.resolve(photo(name === 'logo.png' ? 0.4 : 0)), things, signal })).first!, saved: string[] = [], results: { name: string; bytes: Uint8Array }[] = [];
  const read = (name: string): Promise<Picture | Uint8Array> => { const own = first.kept.read(name); return Promise.resolve(own ? ('bytes' in own ? own.bytes : { width: own.width, height: own.height, left: 0, top: 0, data: new Uint8ClampedArray(own.data) }) : { ...photo(name === 'logo.png' ? 0.4 : 0), left: 0, top: 0 }); };
  const made = makeCommands({ names: ['logo.png', 'mug.jpg', ...first.kept.names], read, results, print: () => undefined, advance: null } as unknown as KitFolder);
  await made.namesFor("found[1].color('#7a2433')");
  (made.names.found as { color: (hex: string) => unknown }[])[1]!.color('#7a2433');
  await made.runLines();
  for (const { name } of results) saved.push(name);
  expect(saved).toEqual(['mug-new.jpg']);
  const { bytes } = results[0]!, at = (640 * W + 400) * 4;
  expect(bytes[at]! > bytes[at + 2]! + 20).toBe(true);
  const text = promptFor('# Commands', { words: 'In wine red', about: '“mug.jpg”', pictures: 2, found: first.words, inLines: true }, [], 3);
  expect(text).toContain('picture 1 beside this text shows them, small');
  expect(text).toContain('picture 2 shows each by its number');
});

it('lays what is found on a shelf, keeps what lines know of a number as long as it means the same thing, and leaves no number that means nothing', async () => {
  const shelf = new KeptShelf(new LinesLeft()), knows = (): boolean => { const had = shelf.lines.names.length > 0; shelf.lines.take({ kind: 'file', name: outName(lineFile('ab'), 1, 'json'), bytes: new Uint8Array(9) }); return had; };
  const lay = async (...all: FoundThing[]): Promise<string[]> => { (await foundFirst({ files: ['mug.jpg'], photo: () => Promise.resolve(photo()), things: () => Promise.resolve(all), signal })).first!.lay(shelf); return [...shelf.pictures.keys()]; };
  const other = { ...thing, cover: cover.slice() };
  expect([await lay(thing, other), knows()]).toEqual([['found1', 'found2'], false]);
  expect([await lay(thing, other), knows()]).toEqual([['found1', 'found2'], true]);
  expect([await lay(thing), knows()]).toEqual([['found1'], false]);
  expect([await lay(other), knows(), shelf.pictures.get('found1')!.facts]).toEqual([['found1'], false, { left: 0, top: 0, isMask: true, of: 'mug.jpg' }]);
});

it('tells a search that broke off from one that found nothing, and a finder that gave no answer, but not a stop', async () => {
  const look = (how: object) => foundFirst({ files: ['mug.jpg'], photo: () => Promise.resolve(photo()), signal, ...how }), broken = () => Promise.reject(new Error('broke'));
  expect(await look({ things: () => Promise.resolve([]) })).toEqual({ first: null, trouble: '' });
  const broke = await look({ things: broken });
  expect([broke.first, broke.trouble]).toEqual([null, expect.stringContaining('broke off')]);
  const byEdges = await look({ standsOut: broken });
  expect([byEdges.first !== null, byEdges.trouble]).toEqual([true, expect.stringContaining('gave no answer')]);
  const stop = new AbortController(); stop.abort();
  await expect(look({ things: broken, signal: stop.signal })).rejects.toThrow('broke');
});
