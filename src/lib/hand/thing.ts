import { rimOf, type HandRim } from './rim';
import { cornersOf, fadeOver, rectAround, type HandCover, type HandRect } from './shape';
import { evenPoints, type HandPhoto, type HandPoint } from './snapPath';

/** An outline shorter than this many pixels, at the size the program saw, is a speck: it keeps the rim it came with. */
const LEAST_OUTLINE = 40;

/** A shape that the photo's border cuts off goes on this far beyond it, so that the border is no edge of it. */
const BEYOND = 40;

/** The closed outlines of a shape, around it and around its holes, the shape always on the same side of the way. */
function outlinesOf({ rect: { x: left, y: top, w, h }, data }: HandCover, photo: HandPhoto): HandPoint[][] {
  const x0 = left > 0 ? 0 : -BEYOND, y0 = top > 0 ? 0 : -BEYOND, x1 = left + w < photo.width ? w : w + BEYOND, y1 = top + h < photo.height ? h : h + BEYOND, wide = x1 - x0 + 1, next = new Int32Array(2 * wide * (y1 - y0 + 1)).fill(-1);
  const at = (x: number, y: number) => (x < x0 || y < y0 || x >= x1 || y >= y1 ? 0 : data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!);
  // Between four neighboring pixels the outline crosses from one side to another. Sides are numbered: above a pixel's middle 2i, left of it 2i + 1.
  for (let y = y0 - 1; y < y1; y += 1) for (let x = x0 - 1; x < x1; x += 1) {
    const inside = [at(x, y) >= 0.5, at(x + 1, y) >= 0.5, at(x + 1, y + 1) >= 0.5, at(x, y + 1) >= 0.5];
    if (inside.every((v) => v === inside[0])) continue;
    const i = (y - y0 + 1) * wide + x - x0 + 1, sides = [2 * i, 2 * (i + 1) + 1, 2 * (i + wide), 2 * i + 1];
    for (let k = 0; k < 4; k += 1) if (inside[k] && !inside[(k + 1) % 4]) { let j = k + 1; while (!inside[(j + 1) % 4]) j += 1; next[sides[k]!] = sides[j % 4]!; }
  }
  const place = (side: number): HandPoint => {
    const i = side >> 1, x = i % wide + x0 - 1, y = Math.floor(i / wide) + y0 - 1, down = side & 1, a = at(x, y), b = at(x + 1 - down, y + down), t = (a - 0.5) / (a - b);
    return { x: left + x + 0.5 + (down ? 0 : t), y: top + y + 0.5 + (down ? t : 0) };
  };
  const outlines: HandPoint[][] = [];
  for (let from = 0; from < next.length; from += 1) if (next[from]! >= 0) {
    const outline: HandPoint[] = [];
    for (let side = from; next[side]! >= 0;) { const to = next[side]!; next[side] = -1; outline.push(place(side)); side = to; }
    outlines.push(outline);
  }
  return outlines;
}

/** Evens out the steps of an outline that was found pixel by pixel. */
function calmed(outline: readonly HandPoint[], scale: number): HandPoint[] {
  let line: readonly HandPoint[] = evenPoints(outline, Math.max(1.5, scale), true);
  for (let round = 0; round < 3; round += 1) line = line.map((p, i) => { const a = line[(i || line.length) - 1]!, b = line[(i + 1) % line.length]!; return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 }; });
  return [...line];
}

/** What the app's object finder made of a stroke's touches: the things they lie on, and what does not belong to them. A pixel is in or out. */
export interface HandThing { readonly on: readonly HandCover[]; readonly off: readonly HandCover[] }

/** All that lies in a shape or within about `reach` pixels of it. */
const around = (shape: Float32Array, { w, h }: HandRect, reach: number): Float32Array => fadeOver(shape, w, h, reach * 1.8).map((v) => (v > 0 ? 1 : 0));
const turned = (shape: Float32Array): Float32Array => shape.map((v) => 1 - v);

/** All that was found as one shape, with `margin` pixels around it, without what does not belong to it. */
function joined(thing: HandThing, margin: number, scale: number, photo: HandPhoto): HandCover | null {
  const rect = rectAround(thing.on.flatMap((one) => cornersOf(one.rect)), margin, photo);
  if (!rect) return null;
  const { w, h } = rect, all = (covers: readonly HandCover[]) => {
    const marks = new Float32Array(w * h);
    for (const { rect: own, data } of covers) {
      const left = Math.max(rect.x, own.x), right = Math.min(rect.x + w, own.x + own.w);
      for (let y = Math.max(rect.y, own.y); y < Math.min(rect.y + h, own.y + own.h); y += 1) for (let x = left; x < right; x += 1) if (data[(y - own.y) * own.w + x - own.x]! >= 0.5) marks[(y - rect.y) * w + x - rect.x] = 1;
    }
    return marks;
  };
  const marks = all(thing.on);
  if (thing.off.length) {
    const off = all(thing.off), thin = 2 * Math.max(1, scale);
    for (let i = 0; i < marks.length; i += 1) if (off[i]) marks[i] = 0;
    // Two outlines of the same edge never agree to the pixel: the thin line that stays beside what was taken away goes too.
    const solid = around(turned(around(turned(marks), rect, thin)), rect, thin + 1), beside = around(off, rect, 3 * thin);
    for (let i = 0; i < marks.length; i += 1) if (beside[i] && !solid[i]) marks[i] = 0;
  }
  return { rect, data: fadeOver(marks, w, h, 3 * Math.max(1, scale)) };
}

/**
 * A thing as the app's object finder outlined it, ready to work on: along all its outlines, holes too, every pixel gets
 * its exact share, or the whole fades out over `soft` pixels.
 */
export function coverOfThing(photo: HandPhoto, thing: HandThing, soft: number, scale: number): { readonly line: readonly HandPoint[]; readonly cover: HandCover | null; readonly mix: HandRim['mix'] } {
  const cover = joined(thing, Math.ceil(Math.max(8 * Math.max(1, scale), soft + 2)), scale, photo), none = () => null;
  if (!cover) return { line: [], cover, mix: none };
  const long = (line: readonly HandPoint[]) => line.reduce((sum, p, i) => { const q = line[(i || line.length) - 1]!; return sum + Math.hypot(p.x - q.x, p.y - q.y); }, 0);
  const outlines = outlinesOf(cover, photo).map((line) => ({ line: calmed(line, scale), long: long(line) })).filter((one) => one.long >= LEAST_OUTLINE * scale).sort((a, b) => b.long - a.long), line = outlines[0]?.line ?? [];
  if (soft > 3 * Math.max(1, scale)) return { line, cover: { rect: cover.rect, data: fadeOver(cover.data, cover.rect.w, cover.rect.h, soft) }, mix: none };
  return outlines.length ? { line, ...rimOf(photo, outlines.map((one) => one.line), cover, scale) } : { line, cover, mix: none };
}

/** The same thing with all of its blurred rim, for taking it off. */
export function widened({ rect, data }: HandCover, scale: number): HandCover {
  const fine = Math.max(1, scale);
  return { rect, data: fadeOver(around(data.map((v) => (v > 0.1 ? 1 : 0)), rect, 4 * fine), rect.w, rect.h, 2 * fine) };
}
