/** The things that stand apart from each other on one clear page, each by itself in its place, so that each can throw its shadow from its own foot. Two that touch stay one: an outline alone does not tell a second foot from the handle of a mug. */
import { labelComponents, type MaskComponent } from '@/lib/pixelOps/connectedComponents';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';

/** The page is looked at in so many cells on its long side: what comes nearer to another than one of them is one thing with it. */
const CELLS = 320, SOLID = 128;
/** What is smaller than this share of the largest is a piece of the nearest. */
const PIECE = 0.03;
/** What lies over another by this share of the narrower one's width, and no farther above it than this share of the height of both, is its upper part, as a shade is of its lamp. */
const OVER = 0.5, NEAR = 0.06;

type Box = MaskComponent['box'];
const between = (from: number, size: number, other: number, its: number): number => Math.max(0, other - from - size, from - other - its);
const farOff = (one: Box, other: Box): number => Math.hypot(between(one.x, one.width, other.x, other.width), between(one.y, one.height, other.y, other.height));
function isOnePart(one: Box, other: Box): boolean {
  const over = Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x), high = Math.max(one.y + one.height, other.y + other.height) - Math.min(one.y, other.y);
  return over >= OVER * Math.min(one.width, other.width) && between(one.y, one.height, other.y, other.height) <= NEAR * high;
}

export function thingsApart(page: Picture): Picture[] {
  const { data, height, width } = page, each = Math.max(1, Math.ceil(Math.max(width, height) / CELLS)), w = Math.ceil(width / each), h = Math.ceil(height / each), cells = new Uint8Array(w * h);
  for (let y = 0, at = 3; y < height; y += 1) { const row = Math.floor(y / each) * w; for (let x = 0; x < width; x += 1, at += 4) if (data[at]! >= SOLID) cells[row + Math.floor(x / each)] = 1; }
  const { components, labels } = labelComponents(cells, w, h);
  if (components.length < 2) return [page];
  const all = [...components].sort((one, other) => other.pixels - one.pixels), large = all.filter(({ pixels }) => pixels >= all[0]!.pixels * PIECE), things: MaskComponent[][] = [];
  for (const one of large) {
    const its = things.filter((parts) => parts.some(({ box }) => isOnePart(box, one.box)));
    for (const parts of its) things.splice(things.indexOf(parts), 1);
    things.push([...its.flat(), one]);
  }
  if (things.length < 2) return [page];
  for (const piece of all.slice(large.length)) { const nearest = (parts: readonly MaskComponent[]): number => Math.min(...parts.map(({ box }) => farOff(box, piece.box))); things.reduce((best, parts) => (nearest(parts) < nearest(best) ? parts : best)).push(piece); }
  return things.map((parts) => {
    const ids = new Set(parts.map(({ id }) => id)), left = Math.min(...parts.map(({ box }) => box.x)) * each, top = Math.min(...parts.map(({ box }) => box.y)) * each;
    const right = Math.min(width, Math.max(...parts.map(({ box }) => box.x + box.width)) * each), bottom = Math.min(height, Math.max(...parts.map(({ box }) => box.y + box.height)) * each), wide = right - left, own = new Uint8ClampedArray(wide * (bottom - top) * 4);
    for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) if (ids.has(labels[Math.floor(y / each) * w + Math.floor(x / each)]!)) { const from = (y * width + x) * 4; own.set(data.subarray(from, from + 4), ((y - top) * wide + x - left) * 4); }
    return { width: wide, height: bottom - top, left: page.left + left, top: page.top + top, data: own };
  });
}
