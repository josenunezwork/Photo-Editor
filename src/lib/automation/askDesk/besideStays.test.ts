import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import type { AskTool } from '@/lib/automation/programBox/kit/photoTools';

import type { Desk } from './desk';
import type { FoundThing } from './found';
import { at, deskWith, going, H, W } from './linesHere.harness';

/** A pink and a tan cap that touch, a badge on the pink one, and the shadow that the pink one throws to the left. */
type Place = readonly [left: number, top: number, right: number, bottom: number];
const PINK: Place = [60, 60, 160, 180], TAN: Place = [160, 80, 260, 180], BADGE: Place = [90, 90, 120, 120], SHADE: Place = [52, 150, 60, 180];
const COLORS = { pink: [214, 90, 140], tan: [190, 150, 100], badge: [250, 250, 250], ground: [200, 200, 196] } as const;
const isIn = ([left, top, right, bottom]: Place, x: number, y: number): boolean => x >= left && x < right && y >= top && y < bottom;
/** The caps have some light and dark of their own. */
function caps(): Pixels {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const color = isIn(BADGE, x, y) ? COLORS.badge : isIn(PINK, x, y) ? COLORS.pink : isIn(TAN, x, y) ? COLORS.tan : COLORS.ground, light = color === COLORS.ground ? (isIn(SHADE, x, y) ? 0.6 : 1) : 1 - ((y - 60) % 40) / 200;
    data.set(color.map((one) => one * light), (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
const thing = (place: Place, partOf: number | null = null): FoundThing => ({ cover: Uint8Array.from({ length: W * H }, (_, p) => (isIn(place, p % W, Math.floor(p / W)) ? 255 : 0)), box: { left: place[0], top: place[1], right: place[2], bottom: place[3] }, color: '#000000', partOf, isThin: false });
/** The app, where the box cannot fill a place itself: it paints all of what was drawn, and hears what stays. */
const heard: (readonly (readonly number[])[])[] = [];
const ask = (({ keepPlaces, places }: { readonly keepPlaces: readonly number[][]; readonly places: readonly number[][] }, own: Uint8ClampedArray<ArrayBuffer> | null) => {
  const payload = own?.slice() ?? caps().data;
  heard.push(keepPlaces);
  for (const place of places) { const xs = place.filter((_, n) => n % 2 === 0), ys = place.filter((_, n) => n % 2 === 1); for (let y = Math.min(...ys); y < Math.max(...ys); y += 1) for (let x = Math.min(...xs); x < Math.max(...xs); x += 1) payload.set(COLORS.ground, (y * W + x) * 4); }
  return Promise.resolve({ header: { step: '1' }, payload });
}) as unknown as AskTool;
const made = async (...programs: string[]): Promise<Desk> => { heard.length = 0; return going(await deskWith(caps(), undefined, { ask, things: [thing(PINK), thing(TAN), thing(BADGE, 1)] }), ...programs); };
/** How many pixels of a place are not as the photo had them; a rim of two pixels may take on the new ground. */
function changed(desk: Desk, [left, top, right, bottom]: Place, rim = 2): number {
  const was = caps().data, now = desk.pictures.get('result')!.pixels.data;
  let many = 0;
  for (let y = top + rim; y < bottom - rim; y += 1) for (let x = left + rim; x < right - rim; x += 1) if ([0, 1, 2].some((c) => Math.abs(now[(y * W + x) * 4 + c]! - was[(y * W + x) * 4 + c]!) > 2)) many += 1;
  return many;
}
const isGround = (desk: Desk, ...spots: readonly (readonly [number, number])[]): boolean[] => spots.map(([x, y]) => at(desk, x, y).every((one, c) => Math.abs(one - COLORS.ground[c]!) < 6));
/** Drawn around the pink one by eye: well into the tan one. */
const DRAWN = '[[34, 50], [186, 50], [186, 190], [34, 190]]', PHOTO = "const photo = await readPicture('a.jpg');";

it.each([
  ['its number', 'clear(photo, found[1])'],
  ['an outline that runs into its neighbor', `clear(photo, ${DRAWN})`],
  ['a box that does', 'clear(photo, [34, 50, 186, 190])'],
  ['a mask of the program\'s own', `clear(photo, maskOf(photo, ${DRAWN}))`],
  ['a line', `photo.away(${DRAWN})`],
])('what goes by %s goes with its shadow and what lies on it, and its neighbor stays whole', async (_, step) => {
  const desk = await made(step.startsWith('photo.') ? `return ${step};` : `${PHOTO} return await ${step};`);
  expect(changed(desk, TAN)).toBe(0);
  expect(isGround(desk, [66, 70], [105, 105], [152, 170], [55, 172])).toEqual([true, true, true, true]);
});
it('the neighbor goes along where the program names it, in one step or in two', async () => {
  for (const step of ['await clear(photo, [found[1], found[2]])', 'await clear(await clear(photo, found[1]), found[2])', 'await clear(photo, [34, 50, 270, 190])'])
    expect(isGround(await made(`${PHOTO} return ${step};`), [66, 70], [105, 105], [152, 170], [170, 100], [250, 170])).toEqual([true, true, true, true, true]);
});
it('stays as it is by now, in the color that a step before gave it', async () => {
  const desk = await made(`${PHOTO} const green = await recolor(photo, found[2], '#2f8b46'); return await clear(green, found[1]);`), [r, g, b] = at(desk, 164, 120);
  expect(g! > r! + 25 && g! > b! + 10).toBe(true);
  expect(isGround(desk, [105, 105], [152, 170])).toEqual([true, true]);
});
it('a part goes from the thing it lies on, and what is drawn on a thing is meant itself', async () => {
  // No ground shows there, so the cap itself goes on.
  for (const step of ['clear(photo, found[3])', 'clear(photo, [[86, 86], [124, 86], [124, 124], [86, 124]])']) {
    const desk = await made(`${PHOTO} return await ${step};`), [r, g] = at(desk, 105, 105);
    expect(r! > g! + 60).toBe(true);
    expect([changed(desk, TAN, 0), changed(desk, [62, 130, 158, 178], 0)]).toEqual([0, 0]);
  }
});
