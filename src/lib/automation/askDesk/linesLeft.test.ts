import { afterEach, expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { newMemory } from '@/lib/automation/askRoad/passes';
import { ProgramBoxError, type ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import * as clearing from '@/lib/automation/programBox/kit/clearMask';
import * as recoloring from '@/lib/automation/programBox/kit/recolor';

import { Desk, type DeskJob } from './desk';
import { LinesLeft } from './linesLeft';

vi.mock('@/lib/automation/programBox/kit/recolor', async (original) => { const real = await original<typeof recoloring>(); return { ...real, recolor: vi.fn(real.recolor) }; });
vi.mock('@/lib/automation/programBox/kit/clearMask', async (original) => { const real = await original<typeof clearing>(); return { ...real, clearCover: vi.fn(real.clearCover) }; });
const recolored = vi.mocked(recoloring.recolor), cleared = vi.mocked(clearing.clearCover);
afterEach(() => { recolored.mockClear(); cleared.mockClear(); });

const W = 320, H = 240, LEFT = [60, 60, 140, 180], RIGHT = [180, 60, 260, 180];
const isIn = ([left, top, right, bottom]: readonly number[], p: number): boolean => { const x = p % W, y = Math.floor(p / W); return x >= left! && x < right! && y >= top! && y < bottom!; };
/** A blue and a red thing on gray, both found. */
const photo = (): Pixels => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.set(isIn(LEFT, p) ? [40, 70, 170] : isIn(RIGHT, p) ? [170, 50, 40] : [200, 200, 196], p * 4); return { width: W, height: H, data }; };
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
/** A desk whose programs run here, with the commands of the box and what the desk hands in. */
async function deskWith(): Promise<Desk> {
  const run: DeskJob['run'] = async (program, _, desk) => {
    const results: ProgramBoxResult[] = [], printed: string[] = [];
    const read = (name: string): Promise<unknown> => { const given = name === 'a.jpg' ? photo() : desk.read(name); if (!given) return Promise.resolve(null); return Promise.resolve('bytes' in given ? new Uint8Array(given.bytes) : { width: given.width, height: given.height, left: 0, top: 0, data: new Uint8ClampedArray(given.data) }); };
    const { names, namesFor, runLines } = makeCommands({ names: ['a.jpg', ...desk.names], open: null, read, results, print: (line: string) => { printed.push(line); }, advance: null, letters: () => null, ask: () => Promise.reject(new Error('nobody is asked')) } as unknown as KitFolder), all = { ...names, ...await namesFor(program) };
    try { await new makeFunction(...Object.keys(all), `"use strict";{${program}\n}`)(...Object.values(all)); await runLines(); } catch (error) { throw new ProgramBoxError('program', (error as Error).message, null, printed.join('\n')); } finally { for (const one of results) desk.onResult(one); }
    return { results, answer: null, printed: printed.join('\n') };
  };
  const cover = (place: readonly number[]): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => (isIn(place, p) ? 255 : 0));
  const desk = new Desk({ files: ['a.jpg'], run, photo: (name: string) => Promise.resolve(name === 'a.jpg' ? photo() : null), memory: newMemory(), signal: new AbortController().signal, wish: '', ports: {}, facts: { rim: false, outside: false }, things: () => Promise.resolve([LEFT, RIGHT].map((place) => ({ cover: cover(place), box: { left: place[0]!, top: place[1]!, right: place[2]!, bottom: place[3]! }, color: '#000000', partOf: null, isThin: false }))) } as unknown as DeskJob);
  await desk.find();
  return desk;
}
async function after(...programs: string[]): Promise<Desk> { const desk = await deskWith(); for (const program of programs) { const { isError, words } = await desk.run(program); if (isError) throw new Error(words); } return desk; }
const at = (desk: Desk, x: number, y: number, name = 'result'): number[] => { const { data, width } = desk.pictures.get(name)!.pixels; return [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)]; };
/** How many numbers differ, and by how much at most; the lists themselves would take a failing test minutes to print. */
const apart = (one: Desk, other: Desk): { readonly many: number; readonly most: number } => { const [a, b] = [one, other].map((desk) => desk.pictures.get('result')!.pixels), differences = a!.data.length === b!.data.length ? Array.from(a!.data, (value, n) => Math.abs(value - b!.data[n]!)).filter((by) => by > 0) : [Infinity]; return { many: differences.length, most: differences.reduce((most, by) => Math.max(most, by), 0) }; };
const isGreen = ([r, g, b]: readonly number[]): boolean => g! > r! + 25 && g! > b! + 10, isBlue = ([r, , b]: readonly number[]): boolean => b! > r! + 60;

it('the next program writes only what is new: the line goes on from its result, with its thing', async () => {
  const [two, one] = await Promise.all([after("return found[1].color('#2f8b46');", "return kept('result').light(-0.5);"), after("return found[1].color('#2f8b46').light(-0.5);")]);
  expect(apart(two, one)).toEqual({ many: 0, most: 0 });
  expect([isGreen(at(two, 100, 120)), at(two, 220, 120), at(two, 20, 20)]).toEqual([true, [170, 50, 40], [200, 200, 196]]);
});
it('a line is kept with the newest outline of its thing, and gives it to the next one', async () => {
  const desk = await after("keep('s', found[1].shrink(20));", "return kept('s').color('#2f8b46');", "keep('other', photo.find(kept('result')).light(-0.9));", "return kept('result').find(2).color('#2f8b46');");
  expect([isBlue(at(desk, 65, 120)), isGreen(at(desk, 100, 120)), isGreen(at(desk, 220, 120))]).toEqual([true, true, true]);
  // The photo as it was, dark only where the mended outline is.
  expect([at(desk, 65, 120, 'other'), at(desk, 100, 120, 'other')[2]! < 120, at(desk, 220, 120, 'other')]).toEqual([[40, 70, 170], true, [170, 50, 40]]);
});
it('what stands is not worked out again, also when the whole line is written anew; another value begins at its step', async () => {
  const desk = await after("return found[1].color('#2f8b46');", "return found[1].color('#2f8b46').light(-0.2);", "return found[1].color('#2f8b46').light(-0.2);");
  expect(recolored).toHaveBeenCalledTimes(1);
  const fresh = await after("return found[1].color('#2f8b46').light(-0.2);");
  expect(apart(desk, fresh)).toEqual({ many: 0, most: 0 });
  recolored.mockClear();
  await desk.run("return found[1].color('#8b2f46').light(-0.2);");
  expect([recolored.mock.calls.length, isGreen(at(desk, 100, 120))]).toEqual([1, false]);
});
it('taking away is slow, so what it left is there for the next program, though nobody kept it', async () => {
  const programs = [-0.1, -0.2].map((by) => `return found[1].away().light(${by.toString()});`), [desk, fresh] = [await after(programs[0]!), await after(programs[1]!)], calls = cleared.mock.calls.length;
  await desk.run(programs[1]!);
  expect(cleared).toHaveBeenCalledTimes(calls);
  expect(apart(desk, fresh)).toEqual({ many: 0, most: 0 });
  // A number means something else once somebody kept another mask under it.
  await desk.run("keep('found1', await found[2].mask);"); await desk.run(programs[1]!);
  expect(isBlue(at(desk, 100, 120))).toBe(true);
});
it('a rule and a step of the program’s own are worked out each time, for nobody knows what they read', async () => {
  const desk = await after('const by = -0.9; return photo.change((r, g, b) => [r + r * by, g + g * by, b + b * by]);', 'const by = -0.1; return photo.change((r, g, b) => [r + r * by, g + g * by, b + b * by]);');
  expect(at(desk, 20, 20)[0]).toBeGreaterThan(150);
});
it('a new ground and a new format go on, too, and the thing is found again in them', async () => {
  const desk = await after("return found[1].color('#2f8b46').fit([200, 200]);", "keep('g', found[1].ground('#ffffff', {size: [400, 400], shadow: false}));", "keep('b', kept('g').color('#2f8b46')); return kept('result').light(-0.5);");
  const { height, width } = desk.pictures.get('result')!.pixels, fresh = await after("return found[1].color('#2f8b46').fit([200, 200]).light(-0.5);");
  expect([width, height, apart(desk, fresh)]).toEqual([200, 200, { many: 0, most: 0 }]);
  expect([isGreen(at(desk, 200, 200, 'b')), at(desk, 5, 5, 'b')]).toEqual([true, [255, 255, 255]]);
});
it('a turned photo goes on, and the thing is still known in it', async () => {
  const desk = await after('return photo.turn(90);', "return kept('result').light(-0.2);", "keep('t', photo.turn(90).find(found[1])); return kept('t').color('#2f8b46');"), { height, width } = desk.pictures.get('result')!.pixels;
  // Clockwise: what stood at x, y stands at height - y, x.
  expect([width, height, isGreen(at(desk, H - 120, 100)), at(desk, H - 120, 220)]).toEqual([H, W, true, [170, 50, 40]]);
});
it('a program that only keeps something on the side leaves the result as it is; without a result it is the first one', async () => {
  const desk = await after("return found[1].color('#2f8b46');", "keep('a', found[2].color('#2f8b46'));", "const p = await found[2].away(); keep('b', p);");
  expect([isGreen(at(desk, 100, 120)), at(desk, 220, 120), isGreen(at(desk, 220, 120, 'a')), at(desk, 220, 120, 'b')[0]! > 190]).toEqual([true, [170, 50, 40], true, true]);
  expect(isGreen(at(await after("keep('a', found[1].color('#2f8b46'));"), 100, 120))).toBe(true);
});
it('the first step of a find takes all that a line takes', async () => {
  const desk = await after("keep('bag', found[1]); return found[1].ground((x, y) => mix('#ffe000', '#ff0000', y), {shadow: false});", "return found[1].join(found[2]).color('#2f8b46', {all: true, keep: photo.find(kept('bag'))});");
  expect([isBlue(at(desk, 100, 120)), isGreen(at(desk, 220, 120))]).toEqual([true, true]);
});
it('own code in between takes nothing away: what it kept goes on as a line, too', async () => {
  const desk = await after("const p = await found[1].color('#2f8b46'); p.data.fill(0, 0, 4); keep('a', p);", "return kept('a').light(-0.5);");
  expect([at(desk, 0, 0), isGreen(at(desk, 100, 120)), at(desk, 220, 120)]).toEqual([[0, 0, 0], true, [170, 50, 40]]);
});
it('kept in one program and gone on from in the same; the later of two with one name counts', async () => {
  const desk = await after("keep('a', found[1].color('#2f8b46')); keep('a', found[2].color('#2f8b46')); return kept('a').light(-0.3);");
  expect([isBlue(at(desk, 100, 120)), isGreen(at(desk, 220, 120)), isGreen(at(desk, 220, 120, 'a'))]).toEqual([true, true, true]);
});
it('`await` gives what was kept as before: a picture, a mask, a value, or that nothing is there', async () => {
  const desk = await after("keep('n', [1, 2]); keep('m', await found[1].mask); keep('p', await photo.light(-0.5));");
  const { words } = await desk.run("const m = await kept('m'), p = await kept('p'); console.log((await kept('n')).length, m.box.left, p.width, p.data.length, await kept('x').catch(() => 'none')); keep('q', recolor(photo, kept('m'), '#2f8b46')); keep('r', kept('m').color('#2f8b46'));");
  expect(words).toContain(`2 60 ${W.toString()} ${(W * H * 4).toString()} none`);
  expect([isGreen(at(desk, 100, 120, 'q')), isGreen(at(desk, 100, 120, 'r'))]).toEqual([true, true]);
  for (const [program, says] of [["return kept('n').light(0.2);", 'is kept as a value'], ["const { width } = kept('p');", 'write “await kept(\'p\')”'], ["return kept('x').light(0.2);", 'Nothing is kept as “x”']] as const) expect((await desk.run(program)).words).toContain(says);
});
it('what a program kept before its mistake is there, and goes on', async () => {
  const desk = await deskWith();
  expect((await desk.run("await keep('a', found[1].color('#2f8b46')); await photo.find('nothing');")).isError).toBe(true);
  await desk.run("return kept('a').light(-0.3);");
  expect(isGreen(at(desk, 100, 120))).toBe(true);
});
it('holds only so much: the oldest state goes, and its steps are worked out again', () => {
  const left = new LinesLeft(100), state = (key: string, many: number): ProgramBoxResult => ({ kind: 'file', name: `~kept/~line ${key}~1.json`, bytes: new Uint8Array(many) });
  expect([left.take(state('a', 60)), left.take(state('b', 60)), left.take({ kind: 'file', name: '~kept/n~2.json', bytes: new Uint8Array(1) })]).toEqual([true, true, false]);
  expect([left.names, left.read('~kept/~line a.json'), left.read('~kept/~line b.json')?.length, left.read('~kept/b.json')]).toEqual([['~kept/~line b.json'], null, 60, null]);
});
