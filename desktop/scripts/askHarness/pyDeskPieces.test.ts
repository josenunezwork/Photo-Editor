/** What only one of two cuts has: a part of the thing is taken, and ground, a hole and a thing beside it are not. The photos are drawn, with some grain on them. */
import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import type { Lit } from '@/lib/automation/cutTool/cutOut';

import { settledPieces, withLeftBehind, type Settled } from './pyDeskPieces';

const WIDE = 480, HIGH = 360;
type Inside = (x: number, y: number) => boolean;
type Color = readonly [number, number, number];
const box = (x0: number, y0: number, x1: number, y1: number): Inside => (x, y) => x >= x0 && x < x1 && y >= y0 && y < y1;
const any = (...all: readonly Inside[]): Inside => (x, y) => all.some((one) => one(x, y));
const less = (one: Inside, other: Inside): Inside => (x, y) => one(x, y) && !other(x, y);
const GROUND: Color = [214, 208, 198], BLUE: Color = [52, 74, 132], RED: Color = [176, 52, 44], WHITE: Color = [240, 238, 232];
/** The last one that holds a pixel colors it. */
function photo(...things: readonly (readonly [Inside, Color])[]): Pixels {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  for (let p = 0; p < WIDE * HIGH; p += 1) {
    const x = p % WIDE, y = Math.floor(p / WIDE), color = things.findLast(([inside]) => inside(x, y))?.[1] ?? GROUND, grain = ((Math.imul(p + 7, 2654435761) >>> 24) % 7) - 3;
    data.set([...color.map((value) => value + grain), 255], p * 4);
  }
  return { width: WIDE, height: HIGH, data };
}
const cover = (inside: Inside, value = 255): Uint8Array => Uint8Array.from({ length: WIDE * HIGH }, (_, p) => (inside(p % WIDE, Math.floor(p / WIDE)) ? value : 0));
/** How much of a place the settled cut has, 0 to 1. */
const has = ({ cover: made }: Pick<Settled, 'cover'>, x: number, y: number): number => made[y * WIDE + x]! / 255;

const BODY = box(140, 80, 340, 260), FOOT = box(150, 259, 200, 300), HANDLE = less(box(339, 120, 400, 220), box(339, 145, 375, 195)), BESIDE = box(341, 200, 430, 300);

it('takes the foot that the first cut left out, and says where it is', () => {
  const made = settledPieces(photo([any(BODY, FOOT), BLUE]), cover(BODY), cover(any(BODY, FOOT)));
  expect([has(made, 175, 280), has(made, 240, 150), has(made, 250, 280)]).toEqual([1, 1, 0]);
  expect(made).toMatchObject({ print: null, beside: [] });
  const [{ bottom, left, right, top }] = made.taken as [Settled['taken'][number]];
  expect([Math.abs(left - 150), Math.abs(right - 200), Math.abs(bottom - 300)].every((off) => off <= 4) && top > 255).toBe(true);
});

it('takes no ground: none at the side, and none in the opening of a handle', () => {
  const mug = any(BODY, HANDLE), made = settledPieces(photo([mug, BLUE]), cover(mug), cover(any(mug, box(339, 120, 400, 220), box(60, 180, 141, 260))));
  expect([has(made, 100, 220), has(made, 357, 170)]).toEqual([0, 0]);
  expect(made).toMatchObject({ taken: [], print: null });
});

it('fills a gap that is of the color of the thing around it', () => {
  const made = settledPieces(photo([BODY, BLUE]), cover(less(BODY, box(200, 140, 260, 200))), cover(BODY));
  expect(has(made, 230, 170)).toBe(1);
});

const LENS = box(130, 130, 220, 210), OTHER_LENS = box(260, 130, 350, 210), FRAME = less(box(116, 116, 364, 224), any(LENS, OTHER_LENS)), lit = (isFace: boolean): readonly Lit[] => [{ isFace, box: { left: 129, top: 131, right: 221, bottom: 209 } }, { isFace, box: { left: 260, top: 130, right: 350, bottom: 210 } }];
it('leaves glasses open whose frame is nearly as pale as the ground, and opens the lenses that the first cut alone had filled', () => {
  const PALE: Color = [226, 220, 210], filled = any(FRAME, LENS, OTHER_LENS), pale = settledPieces(photo([FRAME, PALE]), cover(FRAME), cover(filled)), dark = settledPieces(photo([FRAME, BLUE]), cover(filled), cover(FRAME), lit(false));
  for (const made of [pale, dark]) {
    expect([has(made, 175, 170), has(made, 305, 170), has(made, 240, 170)]).toEqual([0, 0, 1]);
    expect([made.taken.length, made.open.length]).toEqual([0, 2]);
  }
  // Where nobody could read the light, the first cut knows better than the colors.
  expect(settledPieces(photo([FRAME, BLUE]), cover(filled), cover(FRAME)).open).toEqual([]);
});

it('takes a belt for no print on its own middle, though the first cut lacks a little of it there', () => {
  const inside = box(100, 90, 380, 270), belt = less(box(88, 78, 392, 282), inside), made = settledPieces(photo([belt, BLUE]), cover(less(belt, box(200, 78, 230, 90))), cover(any(belt, inside)));
  expect([has(made, 240, 180), has(made, 94, 180)]).toEqual([0, 1]);
  expect(made).toMatchObject({ print: null, taken: [] });
});

it('opens nothing where one of the two cuts found a pale face of the thing by its light, and takes it where the other one lacks it', () => {
  const pages = any(FRAME, LENS, OTHER_LENS);
  for (const [own, other] of [[pages, FRAME], [FRAME, pages]] as const) {
    const made = settledPieces(photo([FRAME, BLUE]), cover(own), cover(other), lit(true));
    expect([has(made, 175, 170), has(made, 305, 170), made.open]).toEqual([1, 1, []]);
  }
});

it('leaves a label that is only a little grayer than the ground, and that the first cut alone saw', () => {
  const label = box(150, 120, 340, 220), made = settledPieces(photo([BODY, BLUE], [label, [202, 197, 188]]), cover(BODY), cover(less(BODY, label)));
  expect([has(made, 250, 170), made.open]).toEqual([1, []]);
});

it('leaves a second thing beside the first one out, and tells where it stands', () => {
  const made = settledPieces(photo([BODY, BLUE], [BESIDE, RED]), cover(BODY), cover(any(BODY, BESIDE)));
  expect(has(made, 400, 250)).toBe(0);
  expect(made.taken).toEqual([]);
  expect(made.beside).toHaveLength(1);
});

it('takes nothing of what stands behind the thing: with an outline of its own, and with none of its colors', () => {
  const sign = box(330, 110, 356, 150), made = settledPieces(photo([sign, [20, 90, 40]], [BODY, BLUE]), cover(BODY), cover(any(BODY, sign)));
  expect([has(made, 350, 130), made.taken]).toEqual([0, []]);
});

it('tells what stands well away from it only where that is large, or of its colors', () => {
  const small = box(30, 60, 70, 96), large = box(20, 40, 100, 130), besides = (other: Inside, color: Color): number => settledPieces(photo([BODY, BLUE], [other, color]), cover(BODY), cover(any(BODY, other))).beside.length;
  expect([besides(small, RED), besides(large, RED), besides(small, BLUE)]).toEqual([0, 1, 1]);
});

it('tells that the first cut saw only a print on the box, a mark that hangs over the rim of a mug, or one that stands apart from it', () => {
  const print = box(190, 130, 290, 200), over = box(310, 180, 380, 230), apart = box(20, 20, 80, 60), cutOf = (mark: Inside, color: Color): Settled => settledPieces(photo([BODY, color], [mark, RED]), cover(mark), cover(any(BODY, mark)));
  const all = [cutOf(print, WHITE), cutOf(over, BLUE), cutOf(apart, BLUE)];
  expect(all.map((made) => made.print)).toMatchObject([{ left: 190, top: 130 }, { left: 310, top: 180 }, { left: 20, top: 20 }]);
  expect(all.map((made) => [made.taken.length, made.beside.length])).toEqual([[0, 1], [0, 1], [0, 1]]);
});

it('takes a large part behind an edge as strong as its outline where it has the colors of the thing, and no thing beside it that lies behind a stronger edge', () => {
  // A bag of two dark colors, and a pale box against a dark one.
  const upper = box(140, 80, 340, 190), lower = box(140, 188, 340, 260), band = box(140, 230, 340, 260), PALE: Color = [196, 188, 176], DARK: Color = [40, 44, 60], WINE: Color = [120, 30, 44], NAVY: Color = [34, 42, 74];
  const bag = settledPieces(photo([upper, WINE], [lower, NAVY], [band, WINE]), cover(upper), cover(any(upper, lower)));
  expect([has(bag, 240, 210), bag.beside]).toEqual([1, []]);
  const two = settledPieces(photo([upper, DARK], [box(150, 100, 200, 140), PALE], [lower, PALE]), cover(upper), cover(any(upper, lower)));
  expect([has(two, 240, 220), two.beside.length]).toEqual([0, 1]);
});

it('believes no haze: a piece that the other cut itself is not sure of needs an outline and the colors', () => {
  const made = settledPieces(photo([BODY, BLUE]), cover(BODY), Uint8Array.from(cover(box(100, 60, 380, 259)), (value, p) => Math.min(value, BODY(p % WIDE, Math.floor(p / WIDE)) ? 255 : 150)));
  expect(made.taken).toEqual([]);
  expect(has(made, 120, 150)).toBe(0);
});

/** A thread leads from the body to this end; the ground has spots beside it. */
const THREAD = box(339, 153, 382, 156), END = box(380, 150, 389, 159), SPOTS = any(box(404, 148, 412, 158), box(396, 176, 405, 184));
const FUR: Color = [156, 112, 62], DARK: Color = [70, 62, 54], GRAY: Color = [124, 128, 134], GOLD: Color = [201, 158, 70], PEARL: Color = [224, 219, 210];
it.each([
  ['a dark spot of the sand, to which a hair of the dog leads', FUR, DARK, DARK],
  ['the gold knob of an antenna, over crumbs of gold', GRAY, GOLD, GOLD],
  ['a price tag on its thread, over dark specks', WHITE, DARK, DARK],
  ['a bead on a thread', BLUE, RED, GROUND],
  ['a pearl as pale as the ground, which hangs on nothing', null, PEARL, GROUND],
] as const)('leaves %s in the cut, and says where it is', (_, thread, end, spots) => {
  const made = settledPieces(photo([BODY, BLUE], [THREAD, thread ?? GROUND], [SPOTS, spots], [END, end]), cover(thread ? any(BODY, THREAD, END) : any(BODY, END)), cover(BODY));
  expect([has(made, 386, 154), made.loose.length]).toEqual([1, 1]);
  const [{ bottom, left, right, top }] = made.loose as [Settled['loose'][number]];
  expect([left - 380, top - 150, right - 389, bottom - 159].every((off) => Math.abs(off) <= 2)).toBe(true);
});

it('says nothing of a tuft of the color of what it hangs on, unless the ground has spots of that color, and nothing of what both cuts have', () => {
  const tuft = any(BODY, box(339, 150, 378, 159), END), cut = any(BODY, box(339, 150, 372, 159), THREAD, END), loose = (drawn: Inside): number => settledPieces(photo([drawn, BLUE]), cover(cut), cover(BODY)).loose.length;
  expect([loose(tuft), loose(any(tuft, SPOTS)), settledPieces(photo([tuft, BLUE]), cover(cut), cover(cut)).loose.length]).toEqual([0, 1, 0]);
});

it('keeps a small part that a cut which takes over has nothing of and says where, leaves a large one out and says where, and is silent of a tuft', () => {
  const tag = box(346, 150, 358, 162), second = box(380, 100, 450, 240), label = box(230, 160, 250, 180), places = (all: readonly Settled['loose'][number][]): readonly number[][] => all.map(({ bottom, left, right, top }) => [left, top, right, bottom].map((side) => Math.round(side / 5) * 5));
  const after = (now: Inside, former: Inside, ...drawn: readonly (readonly [Inside, Color])[]): ReturnType<typeof withLeftBehind> => withLeftBehind(photo([BODY, BLUE], ...drawn), cover(now), cover(former));
  const small = after(BODY, any(BODY, tag), [tag, RED]), tuft = after(BODY, any(BODY, tag), [tag, BLUE]), large = after(BODY, any(BODY, second), [second, RED]), elsewhere = after(label, BODY, [label, WHITE]);
  expect([has(small, 352, 156), places(small.loose), small.beside]).toEqual([1, [[345, 150, 360, 160]], []]);
  expect([has(tuft, 352, 156), tuft.loose, tuft.beside]).toEqual([1, [], []]);
  expect([has(large, 415, 170), large.loose, places(large.beside)]).toEqual([0, [], [[380, 100, 450, 240]]]);
  // What takes over is only the label on the thing.
  expect(places(elsewhere.beside)).toEqual([[140, 80, 340, 260]]);
});
