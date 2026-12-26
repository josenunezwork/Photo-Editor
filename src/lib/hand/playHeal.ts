import { healLineAlong } from '@/tools/paint/healAlong';
import { findStain } from '@/tools/paint/healStain';
import { coverOfCable } from './cableCover';
import { feelFor, LEAST_SURE, REACH } from './feel';
import { cutOut, shrunk, type HandPatch } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { coverAlong, coverInside, curveThrough, rectAround, type HandCover } from './shape';
import { bandOf, snapToSpot, type HandPhoto, type HandPoint } from './snapPath';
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

/** Fills what `cover` marks from its surroundings. */
async function fillUnder({ photo, ports, signal }: HandTask, cover: HandCover): Promise<HandPatch | null | 'too-large'> {
  const { rect } = cover;
  if (rect.w * rect.h > LARGEST_FILL) return 'too-large';
  const fit = Math.floor((Math.hypot(rect.w - rect.h, 2 * Math.sqrt(LARGEST_READ)) - rect.w - rect.h) / 4);
  const margin = Math.min(Math.max(SURROUND, Math.round(Math.min(rect.w, rect.h) * 0.75)), Math.max(0, fit));
  const around = rectAround([{ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y + rect.h }], margin, photo);
  if (!around) return null;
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
function isStain(photo: HandPhoto, way: readonly HandPoint[], radius: number, scale: number): boolean {
  const rect = rectAround(way, radius + SURROUND * scale, photo);
  if (!rect) return false;
  const { width, height, data } = shrunk(photo, rect, scale), [kx, ky] = [rect.w / width, rect.h / height];
  return !!findStain({ width, height, data: new Uint8Array(data.buffer) }, way.map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky })), radius / scale);
}

/** Whether a felt line is an opaque solid object (cable, leash, wire) rather than a translucent stain that lets ground variations through. */
function isOpaqueLine(photo: HandPhoto, way: readonly HandPoint[], wide: number): boolean {
  const half = Math.ceil(wide * 1.5 + 8), { n, k, middle, colors } = bandOf(photo, way, false, half, Math.max(2, wide / 4));
  if (n < 8) return false;
  const coreSpan = Math.max(1, Math.floor(wide * 0.25)), gOff = Math.min(half - 1, Math.ceil(wide * 0.8 + 4));
  const coreL = new Float32Array(n), groundL = new Float32Array(n);
  let meanD = 0, stepCore = 0, stepGround = 0, sumC = 0, sumG = 0;
  for (let i = 0; i < n; i += 1) {
    let cl = 0, ca = 0, cb = 0, cn = 0;
    for (let o = -coreSpan; o <= coreSpan; o += 1) { const at = (i * k + middle + o) * 3; cl += colors[at]!; ca += colors[at + 1]!; cb += colors[at + 2]!; cn += 1; }
    cl /= cn; ca /= cn; cb /= cn;
    const li = (i * k + middle - gOff) * 3, ri = (i * k + middle + gOff) * 3;
    const gl = (colors[li]! + colors[ri]!) / 2, ga = (colors[li + 1]! + colors[ri + 1]!) / 2, gb = (colors[li + 2]! + colors[ri + 2]!) / 2;
    coreL[i] = cl; groundL[i] = gl; sumC += cl; sumG += gl;
    meanD += Math.hypot(cl - gl, ca - ga, cb - gb) / n;
    if (i > 0) { stepCore += Math.abs(cl - coreL[i - 1]!); stepGround += Math.abs(gl - groundL[i - 1]!); }
  }
  const mc = sumC / n, mg = sumG / n;
  let cov = 0, vc = 0, vg = 0;
  for (let i = 0; i < n; i += 1) { const dc = coreL[i]! - mc, dg = groundL[i]! - mg; cov += dc * dg; vc += dc * dc; vg += dg * dg; }
  const corr = cov / Math.sqrt(Math.max(1e-12, vc * vg)), stdRatio = Math.sqrt(vc / Math.max(1e-12, vg)), roughRatio = stepCore / Math.max(1e-9, stepGround);
  return (Math.sqrt(vg / n) > 0.015 && corr < 0.5 && (stdRatio < 0.55 || roughRatio < 0.55)) || (meanD > 0.16 && roughRatio < 0.45 && corr < 0.45);
}

/** Pads a cover's bounding box inside the photo so outward dilation never clips at the rect border. */
function paddedCover({ rect, data }: HandCover, pad: number, photo: HandPhoto): HandCover {
  const x0 = Math.max(0, rect.x - pad), y0 = Math.max(0, rect.y - pad), x1 = Math.min(photo.width, rect.x + rect.w + pad), y1 = Math.min(photo.height, rect.y + rect.h + pad);
  const w = x1 - x0, h = y1 - y0;
  if (w === rect.w && h === rect.h) return { rect, data };
  const out = new Float32Array(w * h);
  for (let y = 0; y < rect.h; y += 1) out.set(data.subarray(y * rect.w, (y + 1) * rect.w), (y + rect.y - y0) * w + rect.x - x0);
  return { rect: { x: x0, y: y0, w, h }, data: out };
}

/** The scratch, cable, stain or fold under a rough line, healed by the healing brush; null when none lies there. `wide` is what the line was felt to be, 0 where it was not. */
async function healLine({ photo, scale, ports, signal }: HandTask, way: readonly HandPoint[], radius: number, wide: number): Promise<HandPatch | null> {
  const result = await healLineAlong({ radius, kept: [], start: null }, way, {
    // Solid opaque lines (cables, leashes, ropes) never go to translucent stain removal even at medium scales.
    size: photo, strengthAt: () => 1, signal, solid: wide > 0 && (isOpaqueLine(photo, way, wide) || (scale > 1.6 && !isStain(photo, way, radius, scale))),
    read: (rect) => ({ width: rect.w, height: rect.h, data: new Uint8Array(cutOut(photo, rect).buffer) }),
    cover: ({ width, height, data }, line) => { const found = wide > 0 ? coverOfCable({ width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length) }, line, wide, scale) : null; return found && { rect: found.rect, cover: found.data }; },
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
  const { radius } = spot, near = Math.floor(radius * 1.7), outer = Math.floor(radius * 3.0), k = Math.floor(fine);
  const read = (x: number, y: number): Color => { const at = (Math.min(height - 1, Math.max(0, Math.floor(y))) * width + Math.min(width - 1, Math.max(0, Math.floor(x)))) * 4; return [data[at]!, data[at + 1]!, data[at + 2]!]; };
  const rings = Array.from({ length: Math.ceil(radius * 3.6) + 1 }, (_, r) => Array.from({ length: WAYS }, (__, way) => {
    const count = Math.max(1, Math.round(r * 6 / WAYS));
    return Array.from({ length: count }, (___, i) => { const turn = (way + (i + 0.5) / count) / WAYS * 2 * Math.PI; return read(spot.x + Math.cos(turn) * r, spot.y + Math.sin(turn) * r); });
  }));
  // The direction most of the others are like tells what lies around; those unlike it lead to something else.
  const ways = Array.from({ length: WAYS }, (_, way) => middleColor(rings.slice(near).flatMap((ring) => ring[way]!)));
  const unlike = (color: Color) => middle(ways.map((other) => apart(color, other))), usual = ways.reduce((best, color) => (unlike(color) < unlike(best) ? color : best));
  const free = ways.map((color) => apart(color, usual) <= 2 * unlike(usual) + 8), around = middleColor(rings.slice(near).flatMap((ring) => ring.filter((_, way) => free[way]).flat()));
  const off = rings.map((ring) => apart(middleColor(ring.filter((_, way) => free[way]).flat()), around));
  const corePeak = Math.max(...off.slice(0, Math.ceil(radius))), noiseFloor = middle(off.slice(near));
  const least = Math.max(1.5, 1.5 * noiseFloor, 0.025 * corePeak);
  // Walk each direction outward independently so oval drops and crumbs with cast shadows do not leave crescent rims.
  const rawReaches = Array.from({ length: WAYS }, (_, way) => {
    const wayOff = rings.map((ring) => apart(middleColor(ring[way]!), around));
    const wayLeast = Math.max(least, 1.35 * middle(wayOff.slice(Math.min(rings.length - 1, Math.floor(radius * 2.2)))), 0.06 * corePeak);
    let r = Math.ceil(radius * 0.75);
    while (r < outer && !(wayOff[r]! <= wayLeast && wayOff[r + 1]! <= wayLeast)) r += 1;
    return r;
  });
  const freeReaches = rawReaches.filter((_, way) => free[way]), medFree = freeReaches.length ? middle(freeReaches) : Math.ceil(radius * 1.4);
  const capped = rawReaches.map((r, way) => (free[way] ? r : Math.min(r, medFree)));
  const reachByWay = capped.map((r, way) => 0.2 * capped[(way + WAYS - 1) % WAYS]! + 0.6 * r + 0.2 * capped[(way + 1) % WAYS]!);
  const maxReach = Math.max(...reachByWay), fade = 2 * fine, rect = rectAround([spot], maxReach + fade + 1, { width, height });
  if (!rect) return null;
  const coverData = new Float32Array(rect.w * rect.h);
  for (let y = rect.y; y < rect.y + rect.h; y += 1) for (let x = rect.x; x < rect.x + rect.w; x += 1) {
    const dx = x + 0.5 - spot.x, dy = y + 0.5 - spot.y, dist = Math.hypot(dx, dy);
    const a = (((Math.atan2(dy, dx) / (2 * Math.PI)) % 1) + 1) % 1 * WAYS, w0 = Math.floor(a) % WAYS, w1 = (w0 + 1) % WAYS, t = a - Math.floor(a);
    const rAt = reachByWay[w0]! * (1 - t) + reachByWay[w1]! * t;
    const u = Math.min(1, Math.max(0, (rAt + fine + fade / 2 - dist) / fade));
    coverData[(y - rect.y) * rect.w + x - rect.x] = u * u * (3 - 2 * u);
  }
  const cover: HandCover = { rect, data: coverData };
  if (free.every(Boolean)) return cover;
  // Only guard directions flagged as another object so bright crumbs themselves are never carved out of their own mask.
  const gap = Math.ceil(2 * fine) + 1, other = 40, count = (2 * k + 1) ** 2;
  for (let y = rect.y - gap; y < rect.y + rect.h + gap; y += 1) for (let x = rect.x - gap; x < rect.x + rect.w + gap; x += 1) {
    const dx = x + 0.5 - spot.x, dy = y + 0.5 - spot.y, dist = Math.hypot(dx, dy);
    const way = Math.floor((((Math.atan2(dy, dx) / (2 * Math.PI)) % 1) + 1) % 1 * WAYS) % WAYS;
    if (free[way] || dist < reachByWay[way]!) continue;
    const sum: [number, number, number] = [0, 0, 0];
    for (let dy2 = -k; dy2 <= k; dy2 += 1) for (let dx2 = -k; dx2 <= k; dx2 += 1) { const color = read(x + dx2, y + dy2); for (let c = 0; c < 3; c += 1) sum[c]! += color[c]! / count; }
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
  const { photo, stroke, scale } = task, { path, size } = stroke, fine = Math.max(1, scale);
  if (stroke.area) {
    const { line, cover: found, note, numbers } = strokeCover(task);
    // Dilate edge-snapped heal outlines like thing masks so antialiased fringes never stay as a sharp halo.
    const snapped = stroke.hold === 'edge' && (numbers.sure ?? 0) >= LEAST_SURE;
    const cover = task.thing || snapped ? found && widened(paddedCover(found, Math.ceil(6 * fine), photo), scale) : coverInside(line, stroke.soft, photo);
    if (!cover) return { say: OUTSIDE, patch: null, path: line };
    const patch = await fillUnder(task, cover);
    if (patch === 'too-large') return { say: TOO_LARGE, patch: null, path: line, numbers };
    return { say: patch ? `Filled the area from its surroundings.${note}` : NOTHING, patch, path: line, numbers };
  }
  if (path.length === 1) {
    const at = path[0]!, largest = Math.max(6, Math.round(Math.max(size * 0.7, 14 * scale)));
    // Search closely around the click first so larger dark wood knots nearby do not steal focus from a clicked crumb.
    const close = snapToSpot(photo, at, { reach: Math.max(3, Math.round(4 * fine)), largest });
    const found = close && Math.hypot(close.x - at.x, close.y - at.y) <= Math.max(close.radius * 1.15, 3 * fine)
      ? close
      : snapToSpot(photo, at, { reach: Math.round(REACH * fine), largest });
    if (!found && !(size > 0)) return { say: 'There is no small spot near that point. Give "size" to heal the place anyway.', patch: null, path };
    const center = found ?? at, cover = found ? coverOfSpot(photo, found, fine) : coverAlong([center], size, 2 * fine, photo), patch = cover ? await fillUnder(task, cover) : null;
    if (patch === 'too-large') return { say: TOO_LARGE, patch: null, path: [center] };
    return { say: patch ? 'Healed the spot.' : NOTHING, patch, path: [center], spotFound: Boolean(found), numbers: { moved: rounded(Math.hypot(center.x - at.x, center.y - at.y) / scale, 1), width: rounded((cover?.rect.w ?? 0) / scale, 1) } };
  }
  // Honor explicit hold:"none" with size by filling the requested strip directly rather than forcing thin-line snap.
  if (stroke.hold === 'none' && size > 0) {
    const way = stroke.corners ? path : curveThrough(path, false, 4);
    const cover = coverAlong(way, size, Math.max(3 * fine, stroke.soft), photo), strip = cover ? await fillUnder(task, cover) : null;
    if (strip === 'too-large') return { say: TOO_LARGE, patch: null, path: way };
    return { say: strip ? 'Filled the strip from its surroundings.' : NOTHING, patch: strip, path: way };
  }
  // The points of a program lie beside the line as often as on it: the line itself is found first, then healed closely.
  const felt = feelFor(photo, { hold: 'line', area: false, path, corners: stroke.corners }, scale), found = felt.sure >= LEAST_SURE;
  const way = found ? felt.line : stroke.corners ? path : curveThrough(path, false, 4);
  const patch = await healLine(task, way, found ? felt.wide / 2 + 4 * fine : Math.max(4, size > 0 ? size / 2 : RING * scale), found ? felt.wide : 0);
  if (patch) return { say: 'Healed the line under the path and left what lies beside it.', patch, path: way, lineFound: found, numbers: { width: rounded(felt.wide / scale, 1), moved: rounded(felt.moved / scale, 1), sure: rounded(felt.sure) } };
  if (!(size > 0)) return { say: 'No thin line lies along that path. Move the points onto it, or give "size" to heal the whole strip.', patch: null, path: way };
  const cover = coverAlong(way, size, Math.max(3 * fine, stroke.soft), photo), strip = cover ? await fillUnder(task, cover) : null;
  if (strip === 'too-large') return { say: TOO_LARGE, patch: null, path: way };
  return { say: strip ? 'No thin line was found, so the whole strip was filled from its surroundings.' : NOTHING, patch: strip, path: way };
}
