import type { HandStroke } from './contract';
import { cellsOf } from './lookAgain';
import { cutOut, layPatch, middleOfList, type HandPatch } from './patch';
import { boxBlurPlane, rectAround } from './shape';
import type { HandPhoto } from './snapPath';

/**
 * A place that stays as it was is a better answer than a spoiled one. Before a stroke is handed over its place is measured
 * against what lies around it and against itself before. The bars were set on ninety-odd results whose true photo is known:
 * none that was right crosses one.
 */
const CELLS = 200, AROUND = 0.3;
/** So many stops the step across the rim may grow at one point of it, and on such a share of the rim. */
const STEP = 0.2, MUCH_RIM = 0.2;
/** What is left of the grain around the place, and of its own, where it went flat; and ground that has no grain to lose. Only for outlined places: a healed spot or line brings its grain along, and its own slope would pass for grain it lost. */
const FLAT = 0.5, NO_GRAIN = 0.012;
/** How much farther than before the color may end up from the one all around. */
const ASTRAY = 0.15;

export type Spoiling = 'edge' | 'flat' | 'color';

/** Pure white stays white beside what gets darker, in a window as it should: no edge of the stroke's own. */
const WHITE = -0.06;

/** Light and color that a stroke takes from the surroundings can be held against them; what is drawn, dyed, lit or darkened on purpose cannot. */
const evens = ({ tool, even }: HandStroke): boolean => even || tool === 'heal' || tool === 'level';
const takesGlare = ({ area, keep }: HandStroke): boolean => area && keep === 'white';

/** What a stroke spoiled, or null when its place is no worse for it. */
export function spoiledBy(photo: HandPhoto, patch: HandPatch, stroke: HandStroke): Spoiling | null {
  if (!evens(stroke) && !takesGlare(stroke)) return null;
  const { rect: box } = patch, whole = rectAround([{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h }], AROUND * Math.max(box.w, box.h) + 12, photo);
  if (!whole) return null;
  const w = Math.max(6, Math.round(whole.w / Math.max(1, Math.max(whole.w, whole.h) / CELLS))), h = Math.max(6, Math.round(whole.h / Math.max(1, Math.max(whole.w, whole.h) / CELLS))), n = w * h;
  const cells = (data: Uint8ClampedArray) => cellsOf({ width: whole.w, height: whole.h, data }, 0, 0, whole.w / w, whole.h / h, w, h);
  const data = cutOut(photo, whole), was = cells(data);
  layPatch({ width: whole.w, height: whole.h, data }, { rect: { ...box, x: box.x - whole.x, y: box.y - whole.y }, data: patch.data });
  const is = cells(data);
  const moved = boxBlurPlane(Float32Array.from({ length: n }, (_, i) => Math.abs(is.light[i]! - was.light[i]!) + 2 * Math.hypot(is.warm[i]! - was.warm[i]!, is.cold[i]! - was.cold[i]!)), w, h, 1, 1, true);
  const some = [...moved].filter((v) => v > 0.03).sort((a, b) => a - b), full = some[Math.floor(some.length * 0.8)] ?? 0;
  if (some.length < 12) return null;
  const share = moved.map((v) => Math.min(1, v / full)), far = boxBlurPlane(share, w, h, Math.max(2, Math.round(Math.sqrt(some.length) * 0.16)), 1, true), core: number[] = [], ring: number[] = [];
  for (let i = 0; i < n; i += 1) if (share[i]! > 0.6) core.push(i); else if (moved[i]! < 0.03 && far[i]! > 0.04) ring.push(i);
  if (core.length < 8 || ring.length < 8) return null;
  const middle = (of: Float32Array, list: readonly number[]) => middleOfList(list.map((i) => of[i]!)), usual = [middle(was.light, ring), middle(was.warm, ring), middle(was.cold, ring)] as const;

  // From each point halfway through the rim to where the stroke is all there and to where it is gone: the step between them, before and after.
  const slope = boxBlurPlane(share, w, h, 2, 1), REACH = Math.max(w, h) * 0.25;
  let rim = 0, darker = 0, stepped = 0;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x;
    if (share[i]! < 0.35 || share[i]! > 0.65) continue;
    const gx = slope[i + 1]! - slope[i - 1]!, gy = slope[i + w]! - slope[i - w]!, long = Math.hypot(gx, gy);
    if (long < 0.01) continue;
    const walk = (way: 1 | -1, isThere: (v: number) => boolean): number => {
      for (let t = 1; t < REACH; t += 1) {
        const px = Math.round(x + way * gx / long * t), py = Math.round(y + way * gy / long * t);
        if (px < 0 || py < 0 || px >= w || py >= h) return -1;
        if (isThere(share[py * w + px]!)) return py * w + px;
      }
      return -1;
    };
    const inner = walk(1, (v) => v > 0.8), outer = walk(-1, (v) => v < 0.08);
    if (inner < 0 || outer < 0 || (takesGlare(stroke) && was.light[outer]! > WHITE)) continue;
    const before = was.light[inner]! - was.light[outer]!, after = is.light[inner]! - is.light[outer]!;
    rim += 1;
    if (Math.abs(after) > Math.abs(before) + STEP) { stepped += 1; if (after < 0) darker += 1; }
  }
  // Where things of several kinds meet at the rim, a healed place may well step against some of them.
  const isOneStuff = middleOfList(ring.map((i) => Math.abs(was.light[i]! - usual[0]))) < 0.4 && middleOfList(ring.map((i) => Math.hypot(was.warm[i]! - usual[1], was.cold[i]! - usual[2]))) < 0.12;
  if (rim > 20 && (takesGlare(stroke) ? darker : isOneStuff ? stepped : 0) > MUCH_RIM * rim) return 'edge';
  const grain = middle(is.rough, core), around = ring.map((i) => was.rough[i]!).sort((a, b) => a - b)[ring.length >> 2]!;
  if (stroke.area && around > NO_GRAIN && grain < FLAT * around && grain < FLAT * middle(was.rough, core)) return 'flat';
  const hue = (c: typeof was) => Math.hypot(middle(c.warm, core) - usual[1], middle(c.cold, core) - usual[2]);
  return evens(stroke) && isOneStuff && hue(is) > hue(was) + ASTRAY ? 'color' : null;
}

const WHY: Readonly<Record<Spoiling, string>> = { edge: 'left an edge that was not there before', flat: 'took the grain away and left a flat patch', color: 'gave the place a color that nothing around it has' };

/** For the one who planned the stroke: what went wrong, that the photo is as it was, and what can do it instead. */
export const sayTakenBack = (how: Spoiling, stroke: HandStroke): string => `It ${WHY[how]}, so it was taken back and the photo is as it was. ${takesGlare(stroke) ? 'Outline all of what is too bright once more, or leave it to Ask with the paid card.' : stroke.tool === 'heal' ? 'Content-Aware Fill or Remove can do it, or Ask with the paid card.' : 'Outline it once more, or use Content-Aware Fill, or Ask with the paid card.'}`;
