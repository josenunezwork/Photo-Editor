import { afterEach, expect, it, vi } from 'vitest';

import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import * as clearing from '@/lib/automation/programBox/kit/clearMask';
import { made } from '@/lib/automation/programBox/kit/lines.harness';
import * as recoloring from '@/lib/automation/programBox/kit/recolor';

import { after, apart, at, deskWith, H, W } from './linesHere.harness';
import { LinesLeft } from './linesLeft';

vi.mock('@/lib/automation/programBox/kit/recolor', async (original) => { const real = await original<typeof recoloring>(); return { ...real, recolor: vi.fn(real.recolor) }; });
vi.mock('@/lib/automation/programBox/kit/clearMask', async (original) => { const real = await original<typeof clearing>(); return { ...real, clearCover: vi.fn(real.clearCover) }; });
const recolored = vi.mocked(recoloring.recolor), cleared = vi.mocked(clearing.clearCover);
afterEach(() => { recolored.mockClear(); cleared.mockClear(); });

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
it('a second word is written down as its first one: what stands under the one is known again by the other', async () => {
  const [desk, line] = [await after('return found[1].away().light(-0.1);'), await after('return photo.find(1).away().light(-0.1);')], calls = cleared.mock.calls.length;
  await desk.run('return found[1].erase().light(-0.2);'); await line.run('return photo.find(1).remove().light(-0.2);');
  expect(cleared).toHaveBeenCalledTimes(calls);
  // Gone, and the ground in its place darker by the new step alone.
  expect([at(desk, 100, 120), at(line, 100, 120), at(desk, 20, 20)]).toEqual([[183, 183, 179], [183, 183, 179], [200, 200, 196]]);
});
const YELLOW = '.change(() => [255, 255, 0, 255])';
it.each([
  `photo.find([100, 120], {apart: 20})${YELLOW}`, `find([100, 120])${YELLOW}`, `find([100, 120], {apart: 20})${YELLOW}`, 'found[1].soften(10).light(-0.8)', `found[1].smooth(2).fillHoles().biggest().withoutThin(4)${YELLOW}`,
  'photo.flip().find(1).light(-0.8)', "photo.add(fill(20, 20, '#28a046'), {keep: found[1]})", "found[1].place(fill(20, 20, '#28a046'), {at: 'top left', opacity: 0.5})", `photo.only((await found[1].facts).box)${YELLOW}`, 'open(await found[2].alone).light(-0.5)',
])('%s means the same on the road and at the desk', async (line) => {
  const [road] = await made(line), { data } = (await after(`return ${line};`)).pictures.get('result')!.pixels, { bytes } = road as { readonly bytes: Uint8Array };
  expect([bytes.length, bytes.reduce((many, value, n) => many + Number(value !== data[n]), 0)]).toEqual([data.length, 0]);
});
it('`say`, `ask` and `refuse` do here what `answer` does here', async () => {
  const printed = async (program: string): Promise<string | undefined> => (await (await deskWith()).run(program)).words.split('It printed:')[1];
  for (const word of ['say', 'ask', 'refuse']) expect([word, await printed(`${word}('The lid is missing.');`)]).toEqual([word, await printed("answer({say: 'The lid is missing.'});")]);
  expect(await printed("say('The lid is missing.');")).toContain('does nothing here');
});
it('holds only so much: the oldest state goes, and its steps are worked out again', () => {
  const left = new LinesLeft(100), state = (key: string, many: number): ProgramBoxResult => ({ kind: 'file', name: `~kept/~line ${key}~1.json`, bytes: new Uint8Array(many) });
  expect([left.take(state('a', 60)), left.take(state('b', 60)), left.take({ kind: 'file', name: '~kept/n~2.json', bytes: new Uint8Array(1) })]).toEqual([true, true, false]);
  expect([left.names, left.read('~kept/~line a.json'), left.read('~kept/~line b.json')?.length, left.read('~kept/b.json')]).toEqual([['~kept/~line b.json'], null, 60, null]);
});
