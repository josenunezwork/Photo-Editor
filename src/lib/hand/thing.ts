import type { HandStroke, HandTool } from './contract';
import { withHair } from './hair';
import { LINEAR, type HandPatch } from './patch';
import type { HandPorts } from './play';
import { rimOf, type HandRim } from './rim';
import { cornersOf, cropped, fadeOver, rectAround, type HandCover, type HandRect } from './shape';
import { evenPoints, type HandPhoto, type HandPoint } from './snapPath';

type Rgb = readonly [number, number, number];

/** An outline shorter than this many pixels, at the size the program saw, is a speck: it keeps the rim it came with. */
const LEAST_OUTLINE = 40;

/** A shape that the photo's border cuts off goes on this far beyond it, so that the border is no edge of it. */
const BEYOND = 40;

/** The closed outlines of a shape, around it and around its holes, the shape always on the same side of the way. */
export function outlinesOf({ rect: { x: left, y: top, w, h }, data }: HandCover, photo: HandPhoto): HandPoint[][] {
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
 * its exact share, or the whole fades out over `soft` pixels. With `hair` its rim is read strand by strand that far.
 */
export async function coverOfThing(
  photo: HandPhoto,
  thing: HandThing,
  soft: number,
  scale: number,
  hair = 0,
  ports?: HandPorts,
  signal?: AbortSignal,
): Promise<{ readonly line: readonly HandPoint[]; readonly cover: HandCover | null; readonly mix: HandRim['mix']; readonly hasRim: HandRim['has'] | null }> {
  const cover = joined(thing, Math.ceil(Math.max(8 * Math.max(1, scale), soft + 2)), scale, photo), none = () => null;
  if (!cover) return { line: [], cover, mix: none, hasRim: null };
  const long = (line: readonly HandPoint[]) => line.reduce((sum, p, i) => { const q = line[(i || line.length) - 1]!; return sum + Math.hypot(p.x - q.x, p.y - q.y); }, 0);
  const outlines = outlinesOf(cover, photo).map((line) => ({ line: calmed(line, scale), long: long(line) })).filter((one) => one.long >= LEAST_OUTLINE * scale).sort((a, b) => b.long - a.long), line = outlines[0]?.line ?? [];
  if (soft > 3 * Math.max(1, scale)) return { line, cover: { rect: cover.rect, data: fadeOver(cover.data, cover.rect.w, cover.rect.h, soft) }, mix: none, hasRim: null };
  if (hair && outlines.length) return { line, cover: await withHair(photo, cover, outlines.map((one) => one.line), hair, ports?.hair, signal), mix: none, hasRim: null };
  if (!outlines.length) return { line, cover, mix: none, hasRim: null };
  const rim = rimOf(photo, outlines.map((one) => one.line), cover, scale);
  return { line, cover: rim.cover, mix: rim.mix, hasRim: rim.has };
}

/** The same thing with all of its blurred rim, for taking it off. */
export function widened({ rect, data }: HandCover, scale: number): HandCover {
  const fine = Math.max(1, scale);
  return { rect, data: fadeOver(around(data.map((v) => (v > 0.1 ? 1 : 0)), rect, 4 * fine), rect.w, rect.h, 2 * fine) };
}

/** Around the pixels a stroke changes, things are looked at this much further, so that their edges are measured there. */
const SEEN_AROUND = 64;

/** What a stroke made of a pixel, made again of the color that is left once the ground behind a rim is taken out of it. */
function anew(tool: HandTool, was: Rgb, became: Rgb): ((own: Rgb) => Rgb) | null {
  const light = (c: Rgb) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  if (tool === 'paint' || tool === 'clone') return () => became;
  if (tool === 'tint') return (own) => { const k = light(own) / Math.max(1e-3, light(was)); return [became[0] * k, became[1] * k, became[2] * k]; };
  return tool === 'lighten' || tool === 'darken' || tool === 'level' ? (own) => own.map((v, c) => v * became[c]! / Math.max(1e-3, was[c]!)) as unknown as Rgb : null;
}

/** What a stroke changed, kept on the things it names, or, where it names none, on all that lies beside those that stay as they are. */
export async function confined(photo: HandPhoto, { rect, data }: HandPatch, { on, off }: HandThing, { tool, hair, scale }: HandStroke, ports?: HandPorts, signal?: AbortSignal): Promise<HandPatch | null> {
  const near = rectAround(cornersOf(rect), Math.max(SEEN_AROUND, hair * 4), photo)!, here = (covers: readonly HandCover[]) => covers.flatMap((cover) => cropped(cover, near) ?? []), beside = !on.length;
  const { cover, mix, hasRim } = await coverOfThing(photo, beside ? { on: here(off), off: [] } : { on: here(on), off: here(off) }, 0, scale, hair, ports, signal), kept = data.slice(), colors = LINEAR;
  let any = false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = (y * rect.w + x) * 4, u = x + rect.x - (cover?.rect.x ?? 0), v = y + rect.y - (cover?.rect.y ?? 0);
    if (!data[i + 3]) continue;
    const at = cover && u >= 0 && v >= 0 && u < cover.rect.w && v < cover.rect.h ? v * cover.rect.w + u : -1, there = at < 0 ? 0 : cover!.data[at]!, part = beside ? 1 - there : there;
    let shared: Rgb | null = null;
    if (part > 0.004 && part < 0.996 && hasRim?.(at)) {
      const p = ((y + rect.y) * photo.width + x + rect.x) * 4, linear = (of: ArrayLike<number>, k: number): Rgb => [colors[of[k]!]!, colors[of[k + 1]!]!, colors[of[k + 2]!]!], change = anew(tool, linear(photo.data, p), linear(data, i));
      shared = change && mix(at, change, data[i + 3]! / 255, beside);
    }
    if (shared) kept.set(shared, i);
    kept[i + 3] = shared ? 255 : Math.round(data[i + 3]! * part);
    any ||= kept[i + 3]! > 0;
  }
  return any ? { rect, data: kept } : null;
}
