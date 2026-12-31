import { expect, it, vi } from 'vitest';

import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { ClearAway, ToolPorts } from '@/lib/automation/askRoad/contract';
import { run } from '@/lib/automation/askRoad/kitRun.harness';
import { FRONT } from '@/lib/automation/programBox/kit/lineFront';
import { forPhoto, ownOf } from '@/lib/automation/projectGist/line';

import { drawn, gistOfDrawn, type Drawn } from './drawn.harness';
import { heldByCode } from './heldByCode';
import { kindOf, lineRecipeOf, recipeOfLine, type LineRecipe } from './lineRecipe';
import { measurePhoto, runLineRecipe, runWithNoModel, type RecipeHands, type RecipePhoto } from './runLineRecipe';

/** The finder this Mac would be for a drawn photo: it holds whatever is far from the ground's color, in any part and at any size. */
const finderOn = (ground: readonly number[] = [250, 250, 250]): ToolPorts['cutout'] => (part) => Promise.resolve(Uint8Array.from({ length: part.width * part.height }, (_, p) => (ground.some((value, c) => Math.abs(part.data[p * 4 + c]! - value) > 30) ? 255 : 0)));
/** One drawn photo, and hands whose programs run in the real kit without a box around it; `calls` counts the programs that ran. */
function handsFor(name: string, how: Drawn = {}, more: Partial<RecipeHands['ports']> = {}): { readonly photo: RecipePhoto; readonly hands: RecipeHands; readonly calls: () => number } {
  const { photo: pixels } = drawn(how);
  let calls = 0;
  return {
    photo: { name, pixels }, calls: () => calls,
    hands: { ports: { cutout: finderOn(how.ground), ...more }, signal: new AbortController().signal, run: (program, file, tools) => { calls += 1; return run(program, tools, [file], (one) => Promise.resolve(one === file ? { width: pixels.width, height: pixels.height, data: new Uint8Array(pixels.data) } : null)); } },
  };
}

const LINE = "photo.find('the block', own.box).ground('#e6dccb')", KNOBBED = "(photo, knobs) => photo.find('the block', own.box).ground(knobs.ground)";
const madeOn = kindOf(gistOfDrawn('first.jpg'));
const recipe = (program: string, knobs: Readonly<Record<string, string>> = {}): LineRecipe => lineRecipeOf({ name: 'beige', program, knobs, wrote: { by: 'a small model', door: 'set', on: '2026-12-31', wish: 'On beige.' }, rows: [{ state: 'good', ran: true, kind: madeOn, needs: ['find'] }] });
/** How many numbers differ: the lists themselves would take a failing test minutes to print. */
const apart = (one: ArrayLike<number>, other: ArrayLike<number>): number => (one.length === other.length ? Array.from(one).filter((value, n) => value !== other[n]).length : Infinity);
const corner = ({ data }: Pixels): number[] => [...data.slice(0, 3)];

it('takes a photo that is like one of those it was made on, though these stand on grounds unlike each other', async () => {
  const grounds: readonly (readonly [number, number, number])[] = [[250, 250, 250], [40, 60, 120], [200, 60, 40], [40, 120, 60]];
  const made = lineRecipeOf({ name: 'beige', program: KNOBBED, knobs: { ground: '#e6dccb' }, wrote: { by: 'a small model', door: 'set', on: '2026-12-31', wish: 'On beige.' }, rows: grounds.map((ground, n) => ({ state: 'good' as const, ran: true, kind: kindOf(gistOfDrawn(`${n.toString()}.jpg`, { ground })), needs: ['find'] })) });
  const { calls, hands, photo } = handsFor('blue.jpg', { ground: [40, 60, 120] }), row = await runLineRecipe(made, photo, hands);
  expect([row.ran, calls() > 0]).toEqual([true, true]);
});

it('asks no model and no paid tool, and refuses a recipe that needs a drawn picture before anything runs', async () => {
  const asked = vi.fn(() => Promise.reject(new Error('a model was asked'))), paid = vi.fn(() => Promise.reject(new Error('a picture was paid for')));
  const { calls, hands, photo } = handsFor('a.jpg', {}, { ask: asked, paint: paid } as never), row = await runLineRecipe(recipe(KNOBBED, { ground: '#e6dccb' }), photo, hands);
  expect([row.state, row.why, row.ran, row.needs, corner(row.picture!)]).toEqual(['good', '', true, ['find'], [0xe6, 0xdc, 0xcb]]);
  // A photo that is not like those it was made on is not run at all, and named with the reason.
  const scene = handsFor('scene.jpg', { busy: true, ground: [150, 130, 100] }), other = await runLineRecipe(recipe(KNOBBED, { ground: '#e6dccb' }), { ...scene.photo, measured: { gist: gistOfDrawn('scene.jpg', { busy: true, ground: [150, 130, 100] }), cover: null } }, scene.hands);
  expect([other.state, other.ran, other.picture, scene.calls()]).toEqual(['left', false, null, 0]);
  expect(other.why).toContain('pattern behind it');
  // What it needs is known from its proof, and again from its text: neither a photo is read nor a program run.
  const before = calls(), measured = vi.spyOn(hands.ports, 'cutout');
  await expect(runLineRecipe({ ...recipe(KNOBBED, { ground: '#e6dccb' }), needs: ['find', 'imagine'] }, photo, hands)).rejects.toThrow(/paid/u);
  await expect(runLineRecipe(recipe("async (photo, knobs) => { open(await imagine(await photo, 'sand under the block')); }"), photo, hands)).rejects.toThrow(/paid/u);
  expect([calls(), measured.mock.calls.length]).toEqual([before, 0]);
  // And where a text reaches the paid tool behind its back, the tool itself draws nothing: the photo is left, and nobody was asked or paid.
  const sly = await runLineRecipe(recipe("async (photo, knobs) => { const tools = [imagine]; open(await tools[0](await photo, 'sand under the block')); }"), photo, hands);
  expect([sly.state, sly.picture]).toEqual(['left', null]);
  // A tool of this Mac is handed the finder and nobody to ask: no way to a model or to money comes along with the hands.
  const cleared = vi.fn<ClearAway>(() => Promise.resolve({ ok: false, usd: 0, say: 'clear: too little ground is left to go on from.' }));
  expect((await runLineRecipe(recipe("(photo, knobs) => photo.find('the block', own.box).away()"), photo, { ...hands, clear: cleared })).state).toBe('left');
  const [, ports, signal] = cleared.mock.calls[0]!;
  expect(Object.keys(ports)).not.toContain('paint');
  await expect(ports.ask({ for: 'mask', model: 'small', page: '', words: '', pictures: [] }, signal)).rejects.toBeInstanceOf(NoAnswer);
  expect(asked).not.toHaveBeenCalled();
  expect(paid).not.toHaveBeenCalled();
});

it('gives the same pixels as the line it was kept from', async () => {
  const { hands, photo } = handsFor('a.jpg'), { gist } = await measurePhoto(photo, hands);
  const line = await runWithNoModel(forPhoto(LINE, ownOf(gist)), photo, hands, { front: FRONT.version, isRecipe: false }), [made] = line.outcome!.results;
  const kept = await runLineRecipe(recipe(recipeOfLine(LINE)), photo, hands), knobbed = await runLineRecipe(recipe(KNOBBED, { ground: '#e6dccb' }), photo, hands), white = await runLineRecipe(recipe(KNOBBED, { ground: '#e6dccb' }), photo, hands, { ground: '#ffffff' });
  expect([kept.state, knobbed.state, white.state]).toEqual(['good', 'good', 'good']);
  expect([apart(kept.picture!.data, made!.bytes), apart(knobbed.picture!.data, made!.bytes)]).toEqual([0, 0]);
  // Another knob is another picture: the ground it names, and the thing as it was.
  expect([corner(white.picture!), apart(white.picture!.data, made!.bytes) > 1000]).toEqual([[255, 255, 255], true]);
  await expect(runLineRecipe(recipe(KNOBBED, { ground: '#e6dccb' }), photo, hands, { ground: 'sand' })).rejects.toThrow(/“ground” takes a color/u);
});

it('holds no place against a picture whose size a recipe hands on by its bare name', () => {
  const { cover, photo } = drawn(), wide = { width: 400, height: 240, data: new Uint8ClampedArray(400 * 240 * 4).fill(255) };
  for (let y = 60; y < 190; y += 1) for (let x = 160; x < 240; x += 1) wide.data.set(photo.data.subarray((y * 240 + x - 80) * 4, (y * 240 + x - 80) * 4 + 4), (y * 400 + x) * 4);
  for (const size of ['{size}', '{size, shadow: false}', '{size: size}']) expect(heldByCode('a.jpg', photo, wide, cover, `(photo, knobs) => { const size = knobs.size; return photo.find('the block', own.box).ground('#ffffff', ${size}); }`).faults).toEqual([]);
});

it('hands a recipe of front 4 its place in the unit of that front, also for a photo smaller than that front sees one', async () => {
  const { hands, photo } = handsFor('a.jpg'), begun: { readonly front?: unknown; readonly isRecipe?: unknown; readonly box: readonly number[] }[] = [], { width } = photo.pixels;
  const heard: RecipeHands = { ...hands, run: (program, name, tools, start) => { begun.push({ ...start, box: (JSON.parse(/own = (\{.*?\}), knobs/u.exec(program)![1]!) as { box: number[] }).box }); return hands.run(program, name, tools, start); } };
  await runLineRecipe(recipe(KNOBBED, { ground: '#e6dccb' }), photo, heard);
  await runLineRecipe({ ...recipe(KNOBBED.replace('.ground(', '.background('), { ground: '#e6dccb' }), front: 4 }, photo, heard);
  const three = begun.find(({ front }) => front === 3), four = begun.find(({ front }) => front === 4);
  expect(begun.every(({ isRecipe }) => isRecipe === true)).toBe(true);
  expect(four!.box.map((one, n) => Math.abs(one - three!.box[n]! * (1000 / width)) <= 1000 / width)).toEqual([true, true, true, true]);
});

it('runs a recipe of front 4 on a photo smaller than that front sees one, with its place in the same unit', async () => {
  const { hands, photo } = handsFor('a.jpg'), started: unknown[] = [], { height, width } = photo.pixels;
  const inFront: RecipeHands = { ...hands, run: (program, _name, tools, start) => { started.push(start); return run(program, tools, ['a.jpg'], () => Promise.resolve({ width, height, data: new Uint8Array(photo.pixels.data) }), start.front === 4 ? 4 : 3, undefined, undefined, start.isRecipe); } };
  const three = await runLineRecipe(recipe(KNOBBED, { ground: '#e6dccb' }), photo, hands), four = await runLineRecipe({ ...recipe(KNOBBED.replace('.ground(', '.background('), { ground: '#e6dccb' }), front: 4 }, photo, inFront);
  expect([started.at(-1), four.why, four.state, corner(four.picture!), apart(four.picture!.data, three.picture!.data)]).toEqual([{ front: 4, isRecipe: true }, '', 'good', [0xe6, 0xdc, 0xcb], 0]);
});
