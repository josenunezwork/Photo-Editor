import { healLineAlong } from '@/tools/paint/healAlong';
import { findStain } from '@/tools/paint/healStain';
import { coverOfCable } from './cableCover';
import { feelFor, LEAST_SURE, REACH, type FeltLine } from './feel';
import { cutOut, shrunk, type HandPatch } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { coverAlong, coverInside, curveThrough, rectAround, type HandCover } from './shape';
import { snapToSpot, type HandPhoto, type HandPoint } from './snapPath';
import { OUTSIDE, strokeCover } from './strokeCover';
import { widened } from './thing';

/** The least of the surroundings the fill looks for its texture in. */
const SURROUND = 60;
/** Half the width of the ring that looks for a thin line, in pixels of the picture the program saw. */
const RING = 11;
/** The rim of a glare is taken to be at least so wide, in the same pixels. */
const LEAST_RIM = 8;
/** The most pixels a fill reads, and the most it fills: about eight seconds. */
const LARGEST_READ = 12_000_000, LARGEST_FILL = 8_000_000;
const HOLE = 1, IGNORED = 2;

/** Areas larger than this are filled at seen-size resolution (~0.38 MP) and upsampled with surround grain so 24 MP holes stay under 1 s. */
const LARGE_FILL_AREA = 1_800_000, LARGE_FILL_TARGET = 380_000;

/** Fills what `cover` marks from its surroundings. */
async function fillUnder({ photo, ports, signal }: HandTask, cover: HandCover): Promise<HandPatch | null | 'too-large'> {
  const { rect } = cover;
  if (rect.w * rect.h > LARGEST_FILL) return 'too-large';
  const fit = Math.floor((Math.hypot(rect.w - rect.h, 2 * Math.sqrt(LARGEST_READ)) - rect.w - rect.h) / 4);
  const margin = Math.min(Math.max(SURROUND, Math.round(Math.min(rect.w, rect.h) * 0.75)), Math.max(0, fit));
  const around = rectAround([{ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }], margin, photo);
  if (!around) return null;
  const src = photo.data, pw = photo.width, down = around.w * around.h > LARGE_FILL_AREA;
  const factor = down ? Math.sqrt((around.w * around.h) / LARGE_FILL_TARGET) : 1;
  const small = down ? shrunk(photo, around, factor) : { width: around.w, height: around.h, data: cutOut(photo, around) };
  const sw = small.width, sh = small.height, state = new Uint8Array(sw * sh);
  const ox = rect.x - around.x, oy = rect.y - around.y, invKx = sw / around.w, invKy = sh / around.h;
  if (down) {
    const step = Math.max(1, factor | 0);
    for (let y = 0; y < around.h; y += step) for (let x = 0; x < around.w; x += step) {
      if (src[((around.y + y) * pw + around.x + x) * 4 + 3]! !== 255) state[Math.min(sh - 1, (y * invKy) | 0) * sw + Math.min(sw - 1, (x * invKx) | 0)] = IGNORED;
    }
  } else for (let p = 0; p < state.length; p += 1) if (small.data[p * 4 + 3]! !== 255) state[p] = IGNORED;
  let hasHole = false;
  for (let y = 0; y < rect.h; y += 1) {
    const sy = down ? Math.min(sh - 1, ((y + oy) * invKy) | 0) : y + oy;
    for (let x = 0; x < rect.w; x += 1) if (cover.data[y * rect.w + x]! > 0 && src[((y + rect.y) * pw + x + rect.x) * 4 + 3]! > 0) {
      state[sy * sw + (down ? Math.min(sw - 1, ((x + ox) * invKx) | 0) : x + ox)] = HOLE; hasHole = true;
    }
  }
  if (!hasHole || !state.includes(0)) return null;
  const filled = await ports.fill(small.data, state, sw, sh, signal);
  if (!filled) return null;
  const data = new Uint8ClampedArray(rect.w * rect.h * 4);
  const readB = (fx: number, fy: number, c: number) => {
    const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
    return (filled[(y0 * sw + x0) * 4 + c]! * (1 - tx) + filled[(y0 * sw + x1) * 4 + c]! * tx) * (1 - ty)
      + (filled[(y1 * sw + x0) * 4 + c]! * (1 - tx) + filled[(y1 * sw + x1) * 4 + c]! * tx) * ty;
  };
  let tile = 0, grain: Int8Array | null = null;
  if (down) {
    const t = Math.min(48, Math.floor(Math.max(ox, around.w - ox - rect.w, oy, around.h - oy - rect.h) * 0.75));
    const bx = ox >= t ? 0 : around.w - t, by = oy >= t ? 0 : around.h - t;
    if (t >= 16 && bx >= 0 && by >= 0 && bx + t <= around.w && by + t <= around.h) {
      tile = t; grain = new Int8Array(t * t * 3);
      for (let y = 0; y < t; y += 1) for (let x = 0; x < t; x += 1) {
        const p = ((around.y + by + y) * pw + around.x + bx + x) * 4, o = (y * t + x) * 3;
        if (src[p + 3]! !== 255) continue;
        const fx = Math.min(sw - 1, Math.max(0, (bx + x + 0.5) * invKx - 0.5)), fy = Math.min(sh - 1, Math.max(0, (by + y + 0.5) * invKy - 0.5));
        for (let c = 0; c < 3; c += 1) grain[o + c] = Math.max(-10, Math.min(10, Math.round(src[p + c]! - readB(fx, fy, c))));
      }
    }
  }
  const fold = (v: number) => { const m = v % (tile * 2); return m < tile ? m : tile * 2 - 1 - m; };
  let any = false;
  for (let y = 0; y < rect.h; y += 1) {
    const fy = down ? Math.min(sh - 1, Math.max(0, (oy + y + 0.5) * invKy - 0.5)) : 0, gy = tile ? fold(oy + y) * tile : 0;
    for (let x = 0; x < rect.w; x += 1) {
      const cAt = y * rect.w + x, srcA = src[((y + rect.y) * pw + x + rect.x) * 4 + 3]!, gw = Math.min(1, cover.data[cAt]! * 2), a = Math.round(gw * srcA);
      if (a === 0) continue;
      const i = cAt * 4;
      if (down) {
        const fx = Math.min(sw - 1, Math.max(0, (ox + x + 0.5) * invKx - 0.5)), go = grain ? (gy + fold(ox + x)) * 3 : -1;
        for (let c = 0; c < 3; c += 1) data[i + c] = Math.max(0, Math.min(255, Math.round(readB(fx, fy, c) + (go >= 0 ? grain![go + c]! * gw : 0))));
      } else { const f = ((y + oy) * sw + x + ox) * 4; data[i] = filled[f]!; data[i + 1] = filled[f + 1]!; data[i + 2] = filled[f + 2]!; }
      data[i + 3] = a; any = true;
    }
  }
  return any ? { rect, data } : null;
}

/** A place where the light has burnt out, filled together with the soft rim around it. */
export async function healBurnt(task: HandTask, line: readonly HandPoint[]): Promise<HandPatch | null | 'too-large'> {
  const { photo, stroke: { area, size, soft }, scale } = task, fine = Math.max(1, scale), rim = 2 * Math.max(soft, LEAST_RIM * scale);
  const cover = coverAlong(area ? [...line, line[0]!] : line, area ? rim : size + rim, 3 * fine, photo), inside = area && coverInside(line, 0, photo);
  if (cover && inside) for (let y = 0; y < inside.rect.h; y += 1) for (let x = 0; x < inside.rect.w; x += 1) {
    if (inside.data[y * inside.rect.w + x]! > 0.5) cover.data[(y + inside.rect.y - cover.rect.y) * cover.rect.w + x + inside.rect.x - cover.rect.x] = 1;
  }
  return cover && fillUnder(task, cover);
}

/** Whether the photo still shows through a line on a large photo, as through the ring of a cup. Seen at full size, where everything is soft, a cable passes for one too. */
function isStain(photo: HandPhoto, way: readonly HandPoint[], radius: number, scale: number, view?: FeltLine['view']): boolean {
  const need = rectAround(way, radius + 24 * scale, photo);
  const fits = view && need && need.x >= view.rect.x && need.y >= view.rect.y && need.x + need.w <= view.rect.x + view.rect.w && need.y + need.h <= view.rect.y + view.rect.h;
  const rect = fits ? view.rect : rectAround(way, radius + SURROUND * scale, photo);
  if (!rect) return false;
  const { width, height, data } = fits ? view.photo : shrunk(photo, rect, scale), [kx, ky] = [rect.w / width, rect.h / height];
  return !!findStain({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, way.map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky })), radius / scale);
}

/** The scratch, cable, stain or fold under a rough line, healed by the healing brush; null when none lies there. `wide` is what the line was felt to be, 0 where it was not. */
async function healLine({ photo, scale, ports, signal }: HandTask, way: readonly HandPoint[], radius: number, wide: number, view?: FeltLine['view']): Promise<HandPatch | null> {
  const result = await healLineAlong({ radius, kept: [], start: null }, way, {
    size: photo, strengthAt: () => 1, signal, solid: wide > 0 && scale > 1.6 && !isStain(photo, way, radius, scale, view),
    pieceLength: scale > 1.6 ? Math.round(145 * scale) : undefined,
    surround: scale > 1.6 ? 48 : undefined,
    fold: ports.fold ? (p, w, r) => ports.fold!(p, w, r, signal) : undefined,
    read: (rect) => ({ width: rect.w, height: rect.h, data: new Uint8Array(cutOut(photo, rect).buffer) }),
    cover: ({ width, height, data }, line) => { const found = wide > 0 ? coverOfCable({ width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) }, line, wide, scale) : null; return found && { rect: found.rect, cover: found.data }; },
    fill: (rect, pixels, state) => ports.fill(pixels, state, rect.w, rect.h, signal, 'strokes'),
  });
  if (!result) return null;
  const { rect, now, healed } = result, data = new Uint8ClampedArray(healed.length);
  const h32 = new Uint32Array(healed.buffer, healed.byteOffset, healed.byteLength >> 2);
  const n32 = new Uint32Array(now.buffer, now.byteOffset, now.byteLength >> 2);
  let any = false;
  for (let p = 0; p < h32.length; p += 1) {
    if (h32[p] === n32[p]) continue;
    const i = p << 2, a = now[i + 3]!;
    if (a === 0 || (healed[i] === now[i] && healed[i + 1] === now[i + 1] && healed[i + 2] === now[i + 2])) continue;
    data[i] = healed[i]!; data[i + 1] = healed[i + 1]!; data[i + 2] = healed[i + 2]!; data[i + 3] = a; any = true;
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
    const { line, cover: found, note, numbers } = await strokeCover(task), cover = task.thing ? found && widened(found, scale) : coverInside(line, stroke.soft, photo);
    if (!cover) return { say: OUTSIDE, patch: null, path: line };
    const patch = await fillUnder(task, cover);
    if (patch === 'too-large') return { say: TOO_LARGE, patch: null, path: line, numbers };
    return { say: patch ? `Filled the area from its surroundings.${note}` : NOTHING, patch, path: line, numbers };
  }
  if (path.length === 1) {
    const at = path[0]!, maxSpot = Math.max(6, Math.round(Math.max(size * 0.7, 14 * scale)));
    let found: (HandPoint & { readonly radius: number }) | null;
    if (scale > 1.6) {
      const reachFull = Math.round(REACH * scale);
      const crop = rectAround([at], Math.ceil(reachFull + maxSpot * 2.4), photo);
      const small = crop ? shrunk(photo, crop, scale) : null;
      const kx = small && crop ? crop.w / small.width : 1, ky = small && crop ? crop.h / small.height : 1;
      const coarse = small && crop ? snapToSpot(small, { x: (at.x - crop.x) / kx, y: (at.y - crop.y) / ky }, { reach: REACH, largest: Math.max(6, Math.round(maxSpot / scale)) }) : null;
      if (coarse && crop) {
        const guess = { x: crop.x + coarse.x * kx, y: crop.y + coarse.y * ky };
        found = snapToSpot(photo, guess, { reach: Math.ceil(scale * 2), largest: Math.min(maxSpot, Math.ceil((coarse.radius + 2) * scale)) })
          ?? { x: guess.x, y: guess.y, radius: Math.max(2, Math.round(coarse.radius * scale)) };
      } else found = null;
    } else {
      found = snapToSpot(photo, at, { reach: Math.round(REACH * Math.max(1, scale)), largest: maxSpot });
    }
    if (!found && !(size > 0)) return { say: 'There is no small spot near that point. Give "size" to heal the place anyway.', patch: null, path };
    const fine = Math.max(1, scale), center = found ?? at, cover = found ? coverOfSpot(photo, found, fine) : coverAlong([center], size, 2 * fine, photo), patch = cover ? await fillUnder(task, cover) : null;
    if (patch === 'too-large') return { say: TOO_LARGE, patch: null, path: [center] };
    return { say: patch ? 'Healed the spot.' : NOTHING, patch, path: [center], spotFound: Boolean(found), numbers: { moved: rounded(Math.hypot(center.x - at.x, center.y - at.y) / scale, 1), width: rounded((cover?.rect.w ?? 0) / scale, 1) } };
  }
  // The points of a program lie beside the line as often as on it: the line itself is found first, then healed closely.
  const felt = feelFor(photo, { hold: 'line', area: false, path, corners: stroke.corners }, scale), found = felt.sure >= LEAST_SURE, fine = Math.max(1, scale);
  const way = found ? felt.line : stroke.corners ? path : curveThrough(path, false, 4);
  const patch = await healLine(task, way, found ? felt.wide / 2 + 4 * fine : Math.max(4, size > 0 ? size / 2 : RING * scale), found ? felt.wide : 0, felt.view);
  if (patch) return { say: 'Healed the line under the path and left what lies beside it.', patch, path: way, lineFound: found, numbers: { width: rounded(felt.wide / scale, 1), moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } };
  if (!(size > 0)) return { say: 'No thin line lies along that path. Move the points onto it, or give "size" to heal the whole strip.', patch: null, path: way };
  const cover = coverAlong(way, size, 3, photo), strip = cover ? await fillUnder(task, cover) : null;
  if (strip === 'too-large') return { say: TOO_LARGE, patch: null, path: way };
  return { say: strip ? 'No thin line was found, so the whole strip was filled from its surroundings.' : NOTHING, patch: strip, path: way };
}
