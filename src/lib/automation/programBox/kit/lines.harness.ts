/** For tests of lines: a program run to its end as the box does (desktop/src/codeBox/worker.ts), with a photo of two things that were found and a layered file. */
import { writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';

import { KEPT, KEPT_LIST, nameOfOut } from '@/lib/automation/programBox/keptNames';
import { pixelKit } from '@/lib/automation/programBox/pixelKit/pixelKit';
import type { BoxStart, Front } from '@/lib/automation/programBox/programBox';

import { makeCommands, type Answer } from './commands';
import { splitPsd } from './container';
import type { KitFolder, KitResult } from './folder';
import { Doc } from './kit';
import { fill, type Picture } from './pictures';

const W = 320, H = 240, LEFT = [60, 60, 140, 180] as const, RIGHT = [180, 60, 260, 180] as const;
type Four = readonly [number, number, number, number];
const isIn = ([left, top, right, bottom]: Four, p: number): boolean => { const x = p % W, y = Math.floor(p / W); return x >= left && x < right && y >= top && y < bottom; };
/** A blue and a red thing on gray. */
const photo = (): Picture => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.set(isIn(LEFT, p) ? [40, 70, 170] : isIn(RIGHT, p) ? [170, 50, 40] : [200, 200, 196], p * 4); return { width: W, height: H, left: 0, top: 0, data }; };
const block = (name: string, id: number, [left, top, right, bottom]: Four, color: string, clear = 0): PsdLayer => {
  const width = right - left, height = bottom - top, { data } = fill(width, height, color);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x + y < clear || width - x + height - y < clear) data[(y * width + x) * 4 + 3] = 0;
  return { name, id, left, top, imageData: { width, height, data } };
};
/** A photo that fills its place, and a bag that was cut out. */
const LAYERED = writePsdUint8Array({ width: 200, height: 200, children: [block('Paper', 1, [0, 0, 200, 200], '#ffffff'), block('Photo', 2, [10, 10, 130, 90], '#5078b4'), block('Bag', 3, [140, 100, 180, 170], '#b43c32', 26)] }, { noBackground: true });
/** Letters as blocks, for a computer without a window. */
const letters: KitFolder['letters'] = (text, { color, size }) => {
  const rgb = [1, 3, 5].map((from) => Number.parseInt(color.slice(from, from + 2), 16)), width = Math.ceil(text.length * size * 0.6 + size * 2), height = Math.ceil(size * 2.5), data = new Uint8ClampedArray(width * height * 4);
  [...text].forEach((letter, n) => { for (let y = Math.round(size * 0.55); y < size * 1.25; y += 1) for (let x = 0; x < size * 0.5; x += 1) if (letter !== ' ') data.set([...rgb, 255], (y * width + Math.floor(size + n * size * 0.6 + x)) * 4); });
  return { width, height, left: 0, top: 0, data };
};
/** What a program is started with: its front, the other words of the start, and files beside the photo or in its place, as pictures, bytes or plain values. */
export interface Start extends BoxStart { readonly files?: Readonly<Record<string, unknown>>; /** A list of one's own for what it leaves: of a program that ends in a mistake, too. */ readonly results?: KitResult[]; /** The app's tools behind the box; without a word nobody is asked. */ readonly ask?: KitFolder['ask']; /** Hears what is printed. */ readonly print?: KitFolder['print'] }
/** What left one box, as the files that the next one is handed. */
export const shelfOf = (results: readonly KitResult[]): Record<string, unknown> => ({ [KEPT_LIST]: [], ...Object.fromEntries(results.flatMap((one) => { const name = nameOfOut(one.name); return name === null ? [] : [[`${KEPT}${name}.${one.name.split('.').at(-1)!}`, one.kind === 'picture' ? { width: one.width, height: one.height, left: 0, top: 0, data: new Uint8ClampedArray(one.bytes) } : new Uint8Array(one.bytes)]]; })) });
const isPicture = (one: unknown): one is Picture => typeof one === 'object' && one !== null && 'data' in one;
const fresh = (one: unknown): Picture | Uint8Array => (one instanceof Uint8Array ? one : isPicture(one) ? { ...one, data: one.data.slice() } : new TextEncoder().encode(JSON.stringify(one)));
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
/** Runs a program to its end as the box does (desktop/src/codeBox/worker.ts), with both things of the photo found. `start`: the front it is written in, without a word 3 as in the box, or all that a start says. `said`: what the person is told. */
export async function ran(program: string, more: readonly string[] = [], start?: Front | Start): Promise<{ readonly results: KitFolder['results']; readonly said: () => Answer | null }> {
  const files = [LEFT, RIGHT].map((place) => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.fill(isIn(place, p) ? 255 : 0, p * 4, p * 4 + 3); return { width: W, height: H, left: 0, top: 0, data }; });
  const { files: own = {}, results = [], ask = () => Promise.reject(new Error('nobody is asked')), print = () => undefined, ...how } = typeof start === 'object' ? start : { front: start };
  const read = (name: string): Promise<Picture | Uint8Array> => Promise.resolve(Object.hasOwn(own, name) ? fresh(own[name]) : name === 'a.psd' ? new Uint8Array(LAYERED) : name === 'green.png' ? fill(W, H, '#28a046') : !name.startsWith(KEPT) ? photo() : name.endsWith('.json') ? new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0, isMask: true, of: 'a.jpg' } })) : files[Number(/\d+/u.exec(name)![0]) - 1]!);
  const folder = { names: ['a.jpg', 'a.psd', ...more, ...Object.keys(own).filter((name) => name !== 'a.jpg'), ...[1, 2].flatMap((n) => [`${KEPT}found${n.toString()}.json`, `${KEPT}found${n.toString()}.png`])], open: null, read, results, print, advance: null, letters, ask } as unknown as KitFolder;
  const { names, namesFor, runLines, said, unfinished } = makeCommands(folder, { ...how, pixelKit }), all = { ...names, ...await namesFor(program) };
  await runLines(await new makeFunction(...Object.keys(all), `"use strict";${program}\n`)(...Object.values(all)) ?? null);
  while (unfinished.atWork.size) await Promise.allSettled(unfinished.atWork);
  const mistake = unfinished.mistake();
  if (mistake) throw mistake.error;
  return { results: folder.results, said };
}
export const made = async (program: string, more: readonly string[] = [], start?: Front | Start): Promise<KitFolder['results']> => (await ran(program, more, start)).results;
export type One = KitFolder['results'][number];
export const named = (all: readonly One[], name: string): One => all.find((one) => 'name' in one && one.name === name)!;
export const names = (all: readonly One[]): string[] => all.map((one) => ('name' in one ? one.name ?? '' : ''));
export const at = (one: One, x: number, y: number): number[] => { const { bytes, width } = one as Extract<One, { kind: 'picture' }>; return [...bytes.slice((y * width + x) * 4, (y * width + x) * 4 + 3)]; };
export const isGreen = ([r, g, b]: readonly number[]): boolean => g! > r! + 25 && g! > b! + 10, isRed = ([r, g]: readonly number[]): boolean => r! > g! + 60;
/** Where a layer of the saved file lies. */
export const placeOf = (one: One, name: string): number[] => { const { bottom, left, right, top } = new Doc(splitPsd(new Uint8Array(one.bytes)), null, {} as KitFolder).one(name); return [left, top, right, bottom]; };
