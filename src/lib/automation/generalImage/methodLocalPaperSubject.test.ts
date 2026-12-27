import { expect, it } from 'vitest';
import { readPaper } from '@/lib/marketplace/plainPaper';
import { settleLooks } from './methodLocalPaperSubject';

const W = 240, H = 200, WHITE = [255, 255, 255] as const;
type Holds = (x: number, y: number) => boolean;
/** A blue ring on pink paper; its lowest part, a foot, has nearly the color of the paper. */
const inHole: Holds = (x, y) => x >= 116 && x < 124 && y >= 86 && y < 94, inRing: Holds = (x, y) => x >= 40 && x < 200 && y >= 40 && y < 140 && !inHole(x, y), inFoot: Holds = (x, y) => x >= 40 && x < 200 && y >= 140 && y < 150;
const data = new Uint8ClampedArray(W * H * 4).map((_, at) => {
  const i = at >> 2, x = i % W, y = Math.floor(i / W), c = at % 4;
  return c === 3 ? 255 : (inRing(x, y) ? [40, 90, 160] : inFoot(x, y) ? [228, 189, 175] : [226, 186, 172])[c]!;
});
const photo = { width: W, height: H, data }, reading = readPaper(photo, WHITE)!;
const look = (sure: number, holds: Holds) => ({ sure, mask: Uint8Array.from({ length: W * H }, (_, i) => (holds(i % W, Math.floor(i / W)) ? 255 : 0)) });
const whole: Holds = (x, y) => inRing(x, y) || inFoot(x, y);

it('lets two looks that agree be less sure than one alone', () => {
  expect(settleLooks(photo, reading, look(0.84, whole), look(0.88, whole))).toMatchObject({ from: 1, areAgreed: true, isDisputed: false });
  expect(settleLooks(photo, reading, look(0.84, whole), null)).toBeNull();
  expect(settleLooks(photo, reading, look(0.84, whole), look(0.88, (x, y) => whole(x, y) && x < 150))).toBeNull();
});

it('gives back what only one look saw and is no paper, and leaves an opening open that only one saw', () => {
  const bitten = settleLooks(photo, reading, look(0.97, whole), look(0.95, (x, y) => whole(x, y) && !(x >= 170 && y < 80)))!;
  expect(bitten).toMatchObject({ from: 1, isDisputed: false });
  expect(bitten.adds![60 * W + 180]).toBe(255);
  const filled = settleLooks(photo, reading, look(0.97, whole), look(0.95, (x, y) => whole(x, y) || inHole(x, y)))!;
  expect(filled).toMatchObject({ adds: null, isDisputed: false });
  expect(filled.clears![90 * W + 120]).toBe(255);
});

it('holds a photo where the looks differ on a part in the color of the paper', () => {
  expect(settleLooks(photo, reading, look(0.97, whole), look(0.95, inRing))).toMatchObject({ isDisputed: true });
  // One that is unsure by itself has no say against a sure one.
  expect(settleLooks(photo, reading, look(0.97, whole), look(0.86, inRing))).toMatchObject({ from: 0, isDisputed: false });
});

it('gives back a part in the color of the paper in shade when it ends in a visible step', () => {
  // The same photo with a foot as dark as a shadow on that paper would be.
  const dark = { ...photo, data: data.map((value, at) => { const i = at >> 2; return at % 4 !== 3 && inFoot(i % W, Math.floor(i / W)) ? value * 0.8 : value; }) };
  const settled = settleLooks(dark, readPaper(dark, WHITE)!, look(0.97, whole), look(0.95, inRing))!;
  expect(settled).toMatchObject({ isDisputed: false });
  expect(settled.adds![145 * W + 120]).toBe(255);
});
