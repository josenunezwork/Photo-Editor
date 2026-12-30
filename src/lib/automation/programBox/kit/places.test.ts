import { expect, it } from 'vitest';

import { photoTools, type ToolQuestion } from './photoTools';
import { areas, type Picture } from './pictures';
import { recolor } from './recolor';
import { traced } from './traced';

const WIDE = 200, HIGH = 160;
const picture = (paint: (x: number, y: number) => readonly number[]): Picture => { const data = new Uint8ClampedArray(WIDE * HIGH * 4); for (let at = 0; at < WIDE * HIGH; at += 1) data.set([...paint(at % WIDE, Math.floor(at / WIDE)), 255], at * 4); return { width: WIDE, height: HIGH, left: 0, top: 0, data }; };
const at = (one: Picture, x: number, y: number): number[] => [...one.data.subarray((y * WIDE + x) * 4, (y * WIDE + x) * 4 + 3)];
/** The tools with an app that says yes to all, and what it was asked. */
function tools(): { asked: ToolQuestion[]; clear: (photo: Picture, what: unknown, how?: { keep?: unknown }) => Promise<Picture>; imagine: (photo: Picture, words: string, how: { keep: unknown }) => Promise<Picture> } {
  const asked: ToolQuestion[] = [], given = photoTools((question) => { asked.push(question); return Promise.resolve({ header: {}, payload: new Uint8ClampedArray(WIDE * HIGH * 4).fill(9) }); }, (work) => work);
  return { asked, ...given } as never;
}
/** Nothing even lies around anything here, so `clear` asks the app. */
const wild = picture((x, y) => [(x * 37 + y * 91) % 255, (x * 71 + y * 13) % 255, (x * 5 + y * 57) % 255]);
const LINE = [[60, 40], [120, 40], [120, 110], [60, 110]];

it('takes the places that `areas` gave, a line that `traced` drew, and an empty list of what stays', async () => {
  const { asked, clear } = tools(), found = areas(wild, (_r, _g, _b, _a, x, y) => x > 20 && x < 40 && y > 20 && y < 40);
  await clear(wild, found, { keep: [] });
  await clear(wild, traced(wild, 'the bottle', LINE), { keep: [traced(wild, 'the soap', LINE)] });
  expect(asked.map(({ keep, keepPlaces, places, see }) => ({ keep, keepPlaces, places, see }))).toEqual([{ places: [[21, 21, 40, 40]], keepPlaces: [], keep: [], see: [] }, { places: [LINE.flat()], keepPlaces: [LINE.flat()], keep: [], see: [] }]);
});
it('takes many small places in turns, each on what the one before left, and says it when there is none', async () => {
  const { asked, clear } = tools();
  await clear(wild, Array.from({ length: 30 }, (_, n) => [20 + n * 5, 50, 25 + n * 5, 60]));
  expect(asked.map(({ places }) => places?.length)).toEqual([12, 12, 6]);
  expect(() => clear(wild, [])).toThrow(/found nothing/u);
  expect(() => clear(wild, ['the cup'])).toThrow(/is a box/u);
});
it('lays what `traced` drew back over a drawing', async () => {
  const { asked, imagine } = tools(), made = await imagine(wild, 'Take the cup away.', { keep: traced(wild, 'the soap', LINE) });
  expect([asked[0]!.keep, at(made, 90, 70), at(made, 10, 10)]).toEqual([[], at(wild, 90, 70), [9, 9, 9]]);
});
it('gives a cloth a new color by its place, and leaves alone what lies on it', () => {
  const cloth = picture((x, y) => (x > 60 && x < 120 && y > 40 && y < 110 ? [22, 22, 24] : x > 150 ? [240, 238, 236] : [40 + y / 8, 84 + y / 4, 96 + y / 4])), now = recolor(cloth, [0, 0, WIDE, HIGH], '#7a2030');
  expect([at(now, 90, 70), at(now, 180, 70)].map((one, n) => one.every((value, c) => Math.abs(value - at(cloth, n ? 180 : 90, 70)[c]!) <= 2))).toEqual([true, true]);
  const [r, g, b] = at(now, 20, 80) as [number, number, number];
  expect(r > g * 2 && r > b * 1.5).toBe(true);
  // Print of the ground's own color on a thing is no ground.
  const printed = picture((x, y) => (x > 60 && x < 120 && y > 40 && y < 110 && !(x > 85 && x < 95 && y > 60 && y < 90) ? [22, 22, 24] : [50, 104, 116]));
  const whole = [0, 0, WIDE, HIGH];
  expect(at(recolor(printed, whole, '#7a2030', { gaps: 'none of these' }), 90, 75)).toEqual([50, 104, 116]);
  expect(at(recolor(printed, whole, '#7a2030', { gaps: [[80, 55, 100, 95]] }), 90, 75)[0]).toBeGreaterThan(100);
  // Only who sees the photo knows which of both it is.
  for (const how of [{}, { gaps: [] }]) expect(() => recolor(printed, whole, '#7a2030', how)).toThrow(/one place.*\[86, 61, 95, 90\]/u);
  // Lettering on a white mug: painting all of the box would be wrong, and nobody can tell what was meant.
  expect(() => recolor(picture((x) => (x % 20 < 3 ? [60, 130, 140] : [240, 240, 240])), [0, 0, WIDE, HIGH], '#7a2030')).toThrow(/no main color/u);
});
