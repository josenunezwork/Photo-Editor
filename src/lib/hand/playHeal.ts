import { healLineAlong } from '@/tools/paint/healAlong';
import { feelFor, LEAST_SURE, REACH } from './feel';
import { cutOut, type HandPatch } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { coverAlong, coverInside, curveThrough, rectAround, type HandCover } from './shape';
import { snapToSpot, type HandPhoto, type HandPoint } from './snapPath';
import { OUTSIDE, strokeCover } from './strokeCover';

/** The least of the surroundings the fill looks for its texture in. */
const SURROUND = 60;
/** Half the width of the ring that looks for a thin line, in pixels of the picture the program saw. */
const RING = 11;
/** Same cap as the healing brush: larger fills stall the browser. */
const LARGEST_FILL = 2_500_000;
const HOLE = 1, IGNORED = 2;

/** Fills what `cover` marks from its surroundings. */
async function fillUnder({ photo, ports, signal }: HandTask, cover: HandCover): Promise<HandPatch | null | 'too-large'> {
  const { rect } = cover;
  if (rect.w * rect.h > LARGEST_FILL) return 'too-large';
  const fit = Math.floor((Math.hypot(rect.w - rect.h, 2 * Math.sqrt(LARGEST_FILL)) - rect.w - rect.h) / 4);
  const margin = Math.min(Math.max(SURROUND, Math.round(Math.min(rect.w, rect.h) * 0.75)), Math.max(0, fit));
  const around = rectAround([{ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }], margin, photo);
  if (!around) return null;
  if (around.w * around.h > LARGEST_FILL) return 'too-large';
  const pixels = cutOut(photo, around), state = new Uint8Array(around.w * around.h), at = (x: number, y: number) => (y + rect.y - around.y) * around.w + x + rect.x - around.x;
  for (let p = 0; p < state.length; p += 1) if (pixels[p * 4 + 3]! !== 255) state[p] = IGNORED;
  let hasHole = false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) if (cover.data[y * rect.w + x]! > 0) {
    const p = at(x, y);
    if (pixels[p * 4 + 3]! > 0) { state[p] = HOLE; hasHole = true; }
  }
  if (!hasHole || !state.includes(0)) return null;
  const filled = await ports.fill(pixels, state, around.w, around.h, signal);
  if (!filled) return null;
  const data = new Uint8ClampedArray(rect.w * rect.h * 4);
  let any = false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const i = (y * rect.w + x) * 4, p = at(x, y), srcA = pixels[p * 4 + 3]!;
    if (srcA === 0) continue;
    const a = Math.round(Math.min(1, cover.data[i / 4]! * 2) * srcA);
    if (a === 0) continue;
    data.set(filled.subarray(p * 4, p * 4 + 3), i);
    data[i + 3] = a; any = true;
  }
  return any ? { rect, data } : null;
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
  let any = false;
  for (let i = 0; i < healed.length; i += 4) {
    const a = now[i + 3]!;
    if (a === 0 || (healed[i] === now[i] && healed[i + 1] === now[i + 1] && healed[i + 2] === now[i + 2])) continue;
    data.set(healed.subarray(i, i + 3), i); data[i + 3] = a; any = true;
  }
  return any ? { rect, data } : null;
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

const NOTHING = 'Nothing near it could be used to heal it.';
const TOO_LARGE = 'That area is too large to heal at once. Heal it in smaller pieces.';

export async function playHeal(task: HandTask): Promise<HandAnswer> {
  const { photo, stroke, scale } = task, { path, size } = stroke;
  if (stroke.area) {
    const { line, note, numbers } = strokeCover(task), cover = coverInside(line, stroke.soft, photo);
    if (!cover) return { say: OUTSIDE, patch: null, path: line };
    const patch = await fillUnder(task, cover);
    if (patch === 'too-large') return { say: TOO_LARGE, patch: null, path: line, numbers };
    return { say: patch ? `Filled the area from its surroundings.${note}` : NOTHING, patch, path: line, numbers };
  }
  if (path.length === 1) {
    const at = path[0]!, found = snapToSpot(photo, at, { reach: Math.round(REACH * Math.max(1, scale)), largest: Math.max(6, Math.round(Math.max(size * 0.7, 14 * scale))) });
    if (!found && !(size > 0)) return { say: 'There is no small spot near that point. Give "size" to heal the place anyway.', patch: null, path };
    const fine = Math.max(1, scale), center = found ?? at, cover = found ? coverOfSpot(photo, found, fine) : coverAlong([center], size, 2 * fine, photo), patch = cover ? await fillUnder(task, cover) : null;
    if (patch === 'too-large') return { say: TOO_LARGE, patch: null, path: [center] };
    return { say: patch ? 'Healed the spot.' : NOTHING, patch, path: [center], numbers: { moved: rounded(Math.hypot(center.x - at.x, center.y - at.y) / scale, 1), width: rounded((cover?.rect.w ?? 0) / scale, 1) } };
  }
  // The points of a program lie beside the line as often as on it: the line itself is found first, then healed closely.
  const felt = feelFor(photo, { hold: 'line', area: false, path, corners: stroke.corners }, scale), found = felt.sure >= LEAST_SURE, fine = Math.max(1, scale);
  const way = found ? felt.line : stroke.corners ? path : curveThrough(path, false, 4);
  const patch = await healLine(task, way, found ? felt.wide / 2 + 4 * fine : Math.max(4, size > 0 ? size / 2 : RING * scale));
  if (patch) return { say: 'Healed the line under the path and left what lies beside it.', patch, path: way, numbers: { width: rounded(felt.wide / scale, 1), moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } };
  if (!(size > 0)) return { say: 'No thin line lies along that path. Move the points onto it, or give "size" to heal the whole strip.', patch: null, path: way };
  const cover = coverAlong(way, size, 3, photo), strip = cover ? await fillUnder(task, cover) : null;
  if (strip === 'too-large') return { say: TOO_LARGE, patch: null, path: way };
  return { say: strip ? 'No thin line was found, so the whole strip was filled from its surroundings.' : NOTHING, patch: strip, path: way };
}
