import { expect, it, vi } from 'vitest';

import { knobsFromText, withKnobs } from '@/lib/automation/programBox/lineRecipeRules';

import { cutByMeasure } from './cutByMeasure';
import { gistOfDrawn } from './drawn.harness';
import { countedRun, kindOf, lineRecipeOf, lineRecipeText, readLineRecipe, type RecipeRan } from './lineRecipe';

const kind = kindOf(gistOfDrawn('a.jpg')), ran = (state: RecipeRan['state']): RecipeRan => ({ state, ran: true, kind, needs: ['find'] });
const kept = lineRecipeOf({
  name: 'white-4x5-a', program: "(photo, knobs) => photo.find('the mug with its handle', own.box).ground(knobs.ground, {size: knobs.size, fills: knobs.fills})", knobs: { ground: '#ffffff', size: '4:5', fills: 0.62 },
  wrote: { by: 'a small model', door: 'set', on: '2026-12-31', wish: 'On white, 4:5, each mug large in the middle' }, rows: [ran('good'), ran('good'), ran('check'), { ...ran('left'), ran: false }],
});
/** A kept file as somebody else may have left it. */
interface Loose { [field: string]: unknown; on: Record<string, unknown>[]; did: Record<string, unknown> }

it('reads a stored recipe back equal, and refuses an unknown version or a broken file whole', () => {
  const text = lineRecipeText(kept), changed = (change: (file: Loose) => void): string => { const file = JSON.parse(text) as Loose; change(file); return JSON.stringify(file); };
  expect(readLineRecipe(text)).toEqual(kept);
  expect(lineRecipeText(readLineRecipe(text))).toBe(text);
  // Only the photos it ran on are counted, and those it failed on are kept as code saw them.
  expect(kept.did).toEqual({ ran: 3, good: 2, check: 1, left: 0, failedOn: [kind] });
  expect(() => readLineRecipe(changed((file) => { file.version = 2; }))).toThrow(/newer version/u);
  expect(() => readLineRecipe(text.slice(0, -40))).toThrow(/broken/u);
  const broken: readonly ((file: Loose) => void)[] = [
    (file) => { file.later = true; }, (file) => { file.on = []; }, (file) => { file.on[0]!.thing = { share: 'much' }; }, (file) => { file.did.good = 99; }, (file) => { file.front = 99; },
    (file) => { file.program = 'photo.light(0.2)'; }, (file) => { file.program = "(photo) => open('a.jpg').light(0.2)"; }, (file) => { file.knobs = { a: 1, b: 2, c: 3, d: 4 }; }, (file) => { file.knobs = { ground: null }; }, (file) => { file.name = '../white'; },
  ];
  for (const change of broken) expect(() => readLineRecipe(changed(change))).toThrow();
});

it('refuses a knob of the wrong kind with its sentence, and never leaves one out', () => {
  const { knobs } = kept;
  expect(withKnobs(knobs, { ground: '#f5f1ea' })).toEqual({ ground: '#f5f1ea', size: '4:5', fills: 0.62 });
  expect(withKnobs(knobs, { size: [1200, 1500], fills: 1 })).toEqual({ ground: '#ffffff', size: [1200, 1500], fills: 1 });
  for (const [given, sentence] of [[{ ground: 5 }, /“ground” takes a color.*not 5/u], [{ ground: 'white' }, /“ground” takes a color/u], [{ size: '#ffffff' }, /“size” takes a size/u], [{ fills: 3 }, /“fills” takes an amount/u], [{ fills: '0.8' }, /“fills” takes an amount/u], [{ shadow: false }, /no knob “shadow”.*ground.*size.*fills/u], [['#f5f1ea'], /by their names/u]] as const) expect(() => withKnobs(knobs, given)).toThrow(sentence);
  // As typed on a command line, a number is read by the kind of its default; what is none is refused all the same.
  expect(knobsFromText(knobs, { fills: '0.8', size: '1200x1500' })).toEqual({ ground: '#ffffff', size: '1200x1500', fills: 0.8 });
  expect(() => knobsFromText(knobs, { fills: 'much' })).toThrow(/“fills” takes an amount.*much/u);
});

it('counts nothing against a recipe that this Mac was too busy for', () => {
  expect(countedRun(kept, [{ ...ran('left'), isMac: true }]).did).toEqual(kept.did);
});

it('is made on the most unlike of the photos it came out right on: many of one kind never take the place of the only one of another', () => {
  const gray = Array.from({ length: 11 }, (_, n) => kindOf(gistOfDrawn(`g${n.toString()}.jpg`, { ground: [240 - n, 240 - n, 240 - n] }))), pink = kindOf(gistOfDrawn('pink.jpg', { ground: [230, 120, 160] }));
  for (const at of [1, 4, 11]) { const kinds = [...gray.slice(0, at), pink, ...gray.slice(at)], { on } = lineRecipeOf({ name: 'one', program: '(photo, knobs) => photo.light(0.1)', wrote: { by: 'a test', door: 'line', on: '2026-12-31', wish: '' }, rows: kinds.map((one) => ({ state: 'good', ran: true, kind: one, needs: [] })) }); expect([on.length, on.filter((one) => one.ground?.color[1] === pink.ground?.color[1]).length]).toEqual([6, 1]); }
});

it('uses no cut of which only a part may have been found, for nobody looks at it here, and uses the same one out of a close box', async () => {
  const photo = { width: 40, height: 40, data: new Uint8ClampedArray(6400).fill(255) }, by = async (share: number, agrees = 1) => {
    const cut = () => Promise.resolve({ ok: true, use: 'look', say: ['x'], thing: 'jar', left: 0, top: 0, pixels: photo, seen: photo, report: { by: 'finder', agrees, empty: { side: 'top', share }, cutOff: [], foot: null, box: { left: 0, top: 0, right: 40, bottom: 40 }, rim: { bitten: 0 } } });
    return cutByMeasure({ box: { left: 0, top: 0, right: 40, bottom: 40 }, photo, words: 'the jar' }, { cut, cutout: vi.fn() } as never, new AbortController().signal);
  };
  expect([(await by(0.4)).ok, (await by(0.1)).ok, (await by(0.1, 0.4)).ok]).toEqual([false, true, false]);
});
