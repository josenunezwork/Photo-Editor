import { healLineAlong } from '@/tools/paint/healAlong';
import { feelFor, LEAST_SURE } from './feel';
import { spotNear, withWhatIsLeft } from './leftBeside';
import { cutOut, type HandPatch } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { coverAlong, coverInside, curveThrough, rectAround, type HandCover } from './shape';
import type { HandPhoto, HandPoint } from './snapPath';
import { OUTSIDE, strokeCover } from './strokeCover';

/** The least of the surroundings the fill looks for its texture in. */
const SURROUND = 60;
/** Half the width of the ring that looks for a thin line, in pixels of the picture the program saw. */
const RING = 11;
/** Bounded parallel fills for well-separated islands on large photos. */
const FILL_CONCURRENCY = 4;

/** Fills what `cover` marks from its surroundings; pixels in `ignore` are marked 2 (neither filled nor copied from). */
async function fillUnder(
  { photo, ports, signal }: HandTask,
  cover: HandCover,
  ignore?: readonly HandCover[],
  marginOverride?: number,
): Promise<HandPatch | null> {
  signal.throwIfAborted();
  const { rect } = cover, margin = marginOverride ?? Math.max(SURROUND, Math.min(280, Math.round(Math.min(rect.w, rect.h) * 0.75)));
  const around = rectAround([{ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }], margin, photo);
  if (!around) return null;
  const pixels = cutOut(photo, around), state = new Uint8Array(around.w * around.h), at = (x: number, y: number) => (y + rect.y - around.y) * around.w + x + rect.x - around.x;
  if (ignore) for (const other of ignore) {
    if (other === cover) continue;
    const x0 = Math.max(around.x, other.rect.x), y0 = Math.max(around.y, other.rect.y), x1 = Math.min(around.x + around.w, other.rect.x + other.rect.w), y1 = Math.min(around.y + around.h, other.rect.y + other.rect.h);
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (other.data[(y - other.rect.y) * other.rect.w + x - other.rect.x]! > 0) state[(y - around.y) * around.w + x - around.x] = 2;
  }
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) if (cover.data[y * rect.w + x]! > 0) state[at(x, y)] = 1;
  const filled = await ports.fill(pixels, state, around.w, around.h, signal);
  signal.throwIfAborted();
  if (!filled) return null;
  const data = new Uint8ClampedArray(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = (y * rect.w + x) * 4, from = at(x, y) * 4;
    data.set(filled.subarray(from, from + 3), i);
    data[i + 3] = Math.round(Math.min(1, cover.data[i / 4]! * 2) * 255);
  }
  return { rect, data };
}

/** The scratch, cable, stain or fold under a rough line, healed by the healing brush; null when none lies there. */
async function healLine({ photo, ports, signal }: HandTask, way: readonly HandPoint[], radius: number): Promise<HandPatch | null> {
  const result = await healLineAlong({ radius, kept: [], start: null }, way, {
    size: photo, strengthAt: () => 1, signal,
    read: (rect) => ({ width: rect.w, height: rect.h, data: new Uint8Array(cutOut(photo, rect).buffer) }),
    fill: (rect, pixels, state) => ports.fill(pixels, state, rect.w, rect.h, signal),
  });
  if (!result) return null;
  const { rect, now, healed } = result, data = new Uint8ClampedArray(healed.length);
  for (let i = 0; i < healed.length; i += 4) if (healed[i] !== now[i] || healed[i + 1] !== now[i + 1] || healed[i + 2] !== now[i + 2]) { data.set(healed.subarray(i, i + 3), i); data[i + 3] = 255; }
  return { rect, data };
}

type Color = readonly [number, number, number];
const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
const middleColor = (colors: readonly Color[]): Color => [middle(colors.map((c) => c[0])), middle(colors.map((c) => c[1])), middle(colors.map((c) => c[2]))];
const apart = (a: Color, b: Color): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** So many directions are looked at around a spot. */
const WAYS = 12;

/**
 * A spot with its soft rim: outwards from its middle until the rings look like what lies around it. A fill that starts
 * inside the rim copies the rim, and a pale disk stays. The middle value of each ring lets a hair pass. Directions in
 * which another thing begins do not count, and the cover keeps a small gap to it: the fill would carry its color over.
 */
function coverOfSpot({ width, height, data }: HandPhoto, spot: HandPoint & { readonly radius: number }, fine: number): HandCover | null {
  const { radius } = spot, near = Math.floor(radius * 1.7), outer = Math.floor(radius * 2.4), k = Math.floor(fine);
  const read = (x: number, y: number): Color => { const at = (Math.min(height - 1, Math.max(0, Math.floor(y))) * width + Math.min(width - 1, Math.max(0, Math.floor(x)))) * 4; return [data[at]!, data[at + 1]!, data[at + 2]!]; };
  const rings = Array.from({ length: Math.ceil(radius * 3) + 1 }, (_, r) => Array.from({ length: WAYS }, (__, way) => {
    const count = Math.max(1, Math.round(r * 6 / WAYS));
    return Array.from({ length: count }, (___, i) => { const turn = (way + (i + 0.5) / count) / WAYS * 2 * Math.PI; return read(spot.x + Math.cos(turn) * r, spot.y + Math.sin(turn) * r); });
  }));
  // The direction most of the others are like tells what lies around; those unlike it lead to something else.
  const ways = Array.from({ length: WAYS }, (_, way) => middleColor(rings.slice(near).flatMap((ring) => ring[way]!)));
  const unlike = (color: Color) => middle(ways.map((other) => apart(color, other))), usual = ways.reduce((best, color) => (unlike(color) < unlike(best) ? color : best));
  const free = ways.map((color) => apart(color, usual) <= 2 * unlike(usual) + 8), around = middleColor(rings.slice(near).flatMap((ring) => ring.filter((_, way) => free[way]).flat()));
  const off = rings.map((ring) => apart(middleColor(ring.filter((_, way) => free[way]).flat()), around));
  const least = Math.max(1.5, 1.5 * middle(off.slice(near)), 0.025 * Math.max(...off.slice(0, Math.ceil(radius))));
  let reach = Math.ceil(radius * 0.8);
  while (reach < outer && !(off[reach]! <= least && off[reach + 1]! <= least)) reach += 1;
  const cover = coverAlong([spot], (reach + fine) * 2, 2 * fine, { width, height });
  if (!cover || free.every(Boolean)) return cover;
  // Blurred a little, so that no thread of a cloth is taken for another thing.
  const { rect } = cover, gap = Math.ceil(2 * fine) + 1, other = 40, count = (2 * k + 1) ** 2;
  for (let y = rect.y - gap; y < rect.y + rect.h + gap; y += 1) for (let x = rect.x - gap; x < rect.x + rect.w + gap; x += 1) {
    if (Math.hypot(x + 0.5 - spot.x, y + 0.5 - spot.y) < reach) continue;
    const sum: [number, number, number] = [0, 0, 0];
    for (let dy = -k; dy <= k; dy += 1) for (let dx = -k; dx <= k; dx += 1) { const color = read(x + dx, y + dy); for (let c = 0; c < 3; c += 1) sum[c]! += color[c]! / count; }
    if (apart(sum, around) <= other) continue;
    for (let v = Math.max(rect.y, y - gap); v <= Math.min(rect.y + rect.h - 1, y + gap); v += 1) for (let u = Math.max(rect.x, x - gap); u <= Math.min(rect.x + rect.w - 1, x + gap); u += 1) {
      if (Math.hypot(u - x, v - y) <= gap) cover.data[(v - rect.y) * rect.w + u - rect.x] = 0;
    }
  }
  return cover;
}

/** Fills one or more covers: small or dense groups run in one masked call; wide 24 MP islands run in bounded parallel with straight-alpha composition. */
async function fillCovers(task: HandTask, covers: readonly HandCover[]): Promise<HandPatch | null> {
  task.signal.throwIfAborted();
  if (covers.length === 1) return fillUnder(task, covers[0]!);
  const union = rectAround(covers.flatMap(({ rect: r }) => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y + r.h }]), 0, task.photo);
  if (!union) return null;
  const maxIsland = Math.max(...covers.map((c) => Math.min(c.rect.w, c.rect.h)));
  const unionMargin = Math.max(SURROUND, Math.min(180, Math.round(maxIsland * 0.75)));
  const unionArea = (union.w + unionMargin * 2) * (union.h + unionMargin * 2);
  const sumArea = covers.reduce((s, { rect: r }) => { const m = Math.max(SURROUND, Math.round(Math.min(r.w, r.h) * 0.75)); return s + (r.w + m * 2) * (r.h + m * 2); }, 0);
  if (union.w * union.h <= 360_000 || sumArea >= 0.72 * unionArea) {
    const data = new Float32Array(union.w * union.h);
    for (const { rect: r, data: src } of covers) for (let y = 0; y < r.h; y += 1) for (let x = 0; x < r.w; x += 1) {
      const v = src[y * r.w + x]!;
      if (v > 0) { const d = (y + r.y - union.y) * union.w + x + r.x - union.x; if (v > data[d]!) data[d] = v; }
    }
    return fillUnder(task, { rect: union, data }, undefined, unionMargin);
  }
  const patches: HandPatch[] = [];
  for (let i = 0; i < covers.length; i += FILL_CONCURRENCY) {
    task.signal.throwIfAborted();
    const batch = await Promise.all(covers.slice(i, i + FILL_CONCURRENCY).map((cover) => fillUnder(task, cover, covers, Math.max(SURROUND, Math.min(140, Math.round(Math.min(cover.rect.w, cover.rect.h) * 0.6))))));
    task.signal.throwIfAborted();
    for (const p of batch) if (p) patches.push(p);
  }
  if (!patches.length) return null;
  const rel = rectAround(patches.flatMap(({ rect: r }) => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y + r.h }]), 0, task.photo);
  if (!rel) return null;
  const data = new Uint8ClampedArray(rel.w * rel.h * 4);
  for (const { rect: r, data: src } of patches) for (let y = 0; y < r.h; y += 1) for (let x = 0; x < r.w; x += 1) {
    const s = (y * r.w + x) * 4, a1 = src[s + 3]!;
    if (!a1) continue;
    const d = ((y + r.y - rel.y) * rel.w + x + r.x - rel.x) * 4, a0 = data[d + 3]!;
    if (!a0) { data[d] = src[s]!; data[d + 1] = src[s + 1]!; data[d + 2] = src[s + 2]!; data[d + 3] = a1; continue; }
    const f0 = a0 / 255, f1 = a1 / 255, f = f0 + f1 * (1 - f0), w0 = f0 * (1 - f1);
    for (let c = 0; c < 3; c += 1) data[d + c] = Math.round((data[d + c]! * w0 + src[s + c]! * f1) / f);
    data[d + 3] = Math.round(f * 255);
  }
  return { rect: rel, data };
}

const NOTHING = 'Nothing near it could be used to heal it.';

export async function playHeal(task: HandTask): Promise<HandAnswer> {
  const { photo, stroke, scale } = task, { path, size } = stroke;
  if (stroke.area) {
    const { line, note, numbers } = strokeCover(task), drawn = coverInside(line, stroke.soft, photo), covers = drawn ? withWhatIsLeft(photo, drawn, Math.max(1, scale)) : null;
    if (!covers) return { say: OUTSIDE, patch: null, path: line };
    const patch = await fillCovers(task, covers);
    return { say: patch ? `Filled the area from its surroundings.${note}` : NOTHING, patch, path: line, numbers };
  }
  if (path.length === 1) {
    const at = path[0]!, fine = Math.max(1, scale), found = size > 0 ? null : spotNear(photo, at, scale, 0);
    if (!found && !(size > 0)) return { say: 'There is no small spot near that point. Give "size" to heal the place anyway.', patch: null, path };
    const center = found ?? at, spot = found ? coverOfSpot(photo, found, fine) : coverAlong([center], size, 2 * fine, photo);
    const covers = spot ? withWhatIsLeft(photo, spot, fine, false) : null, patch = covers && await fillCovers(task, covers);
    return { say: patch ? 'Healed the spot.' : NOTHING, patch, path: [center], numbers: { moved: rounded(Math.hypot(center.x - at.x, center.y - at.y) / scale, 1), width: rounded((patch?.rect.w ?? 0) / scale, 1) } };
  }
  // The points of a program lie beside the line as often as on it: the line itself is found first, then healed closely.
  const felt = feelFor(photo, { hold: 'line', area: false, path, corners: stroke.corners }, scale), found = felt.sure >= LEAST_SURE, fine = Math.max(1, scale);
  const way = found ? felt.line : stroke.corners ? path : curveThrough(path, false, 4);
  const patch = await healLine(task, way, found ? felt.wide / 2 + 4 * fine : Math.max(4, size > 0 ? size / 2 : RING * scale));
  task.signal.throwIfAborted();
  if (patch) return { say: 'Healed the line under the path and left what lies beside it.', patch, path: way, numbers: { width: rounded(felt.wide / scale, 1), moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } };
  if (!(size > 0)) return { say: 'No thin line lies along that path. Move the points onto it, or give "size" to heal the whole strip.', patch: null, path: way };
  const cover = coverAlong(way, size, 3, photo), strip = cover && await fillUnder(task, cover);
  return { say: strip ? 'No thin line was found, so the whole strip was filled from its surroundings.' : NOTHING, patch: strip, path: way };
}
