/** Dust, crumbs and tiny scuffs: `specksOf` finds them, `healSpots` lays clean ground of the same photo over them. Two steps, so that whoever asked can look at what was found, for a screw or the dot of an i is a speck, too. */
import { boxOf, cut, cutCover, wider, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { encodeLinear, linearRgbToLab, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { dilate } from '@/lib/marketplace/morphology';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { lumaAt } from './grain';

/** A speck is at most this share of the long side across, and never wider than what MOST_RADIUS can heal with its feather. */
const SHARE = 0.05, MOST_ACROSS = 32;
/** More specks than this, or more of the ground, and it is the ground's own pattern. */
const MOST_SPECKS = 1500, MOST_COVERED = 0.04;
/** Tuned on wood, granite and glare: a neighbourhood look is this much easier; steps for one unit of Lab, and from where a color counts (JPEG stays well under); a ground this restless is speckled stone. */
const EASED = 0.85, COLOR = 2, COLOR_LOW = 6 * COLOR, COLOR_HIGH = 12 * COLOR, SPECKLED = 48;
/** A lit rim beside its own shadow: each half may be this much fainter than a speck of one sign, but not under so many steps. */
const PAIR = 0.3, PAIR_LEAST = 20;
const DIRECTIONS = [[1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1]] as const;

export interface SpeckAsk {
  /** In the photo's size, not 0 where to look; else everywhere. */
  readonly on?: Uint8Array;
  /** In the photo's size, not 0 on what is no speck: lettering, screws, other things. */
  readonly keep?: Uint8Array;
  /** Across, in pixels. */
  readonly most?: number;
  /** Only lighter, or only darker ones than their ground. */
  readonly isLight?: boolean;
}
export interface Specks { readonly spots: readonly Box[]; /** The ground itself looks like specks: none are told. */ readonly isTexture: boolean }

/** The least or the most along lines, `reach` pixels to both sides, at the same cost for any reach (van Herk). */
function along(from: Uint8Array, { height, width }: Size, reach: number, [dx, dy]: readonly [number, number], isMost: boolean): Uint8Array {
  const out = new Uint8Array(from.length), k = Math.max(1, Math.round(reach / Math.hypot(dx, dy))), span = 2 * k + 1, step = dy * width + dx, room = Math.max(width, height) + 2 * k, line = new Uint8Array(room), g = new Uint8Array(room), h = new Uint8Array(room);
  const of = (a: number, b: number): number => ((a > b) === isMost ? a : b);
  for (let y0 = 0; y0 < height; y0 += 1) {
    const isTop = y0 < dy, first = isTop || dx >= 0 ? 0 : Math.max(0, width + dx), end = isTop ? width : dx > 0 ? Math.min(width, dx) : dx < 0 ? width : 0;
    for (let x0 = first; x0 < end; x0 += 1) {
      const n = 1 + Math.min(dx > 0 ? Math.floor((width - 1 - x0) / dx) : dx < 0 ? Math.floor(x0 / -dx) : Infinity, dy > 0 ? Math.floor((height - 1 - y0) / dy) : Infinity), total = n + 2 * k, start = y0 * width + x0;
      line.fill(isMost ? 0 : 255, 0, total);
      for (let q = 0; q < n; q += 1) line[q + k] = from[start + q * step]!;
      for (let q = 0; q < total; q += 1) g[q] = q % span === 0 ? line[q]! : of(g[q - 1]!, line[q]!);
      for (let q = total - 1; q >= 0; q -= 1) h[q] = q === total - 1 || q % span === span - 1 ? line[q]! : of(h[q + 1]!, line[q]!);
      for (let q = 0; q < n; q += 1) out[start + q * step] = of(h[q]!, g[q + 2 * k]!);
    }
  }
  return out;
}
const square = (from: Uint8Array, size: Size, reach: number, isMost: boolean): Uint8Array => along(along(from, size, reach, [1, 0], isMost), size, reach, [0, 1], isMost);
/** By how much each pixel stands out from what a square larger than a speck can follow. */
function squareHat(from: Uint8Array, size: Size, reach: number, isLight: boolean): Uint8Array {
  return square(square(from, size, reach, !isLight), size, reach, isLight).map((ground, p) => (isLight ? from[p]! - ground : ground - from[p]!));
}
/** The same for lines, the least of eight directions: a line of grain or a streak of sheen goes on in one of them and says nothing. Only around `where`. */
function lineHat(all: Uint8Array, size: Size, reach: number, isLight: boolean, where: Uint8Array): Uint8Array {
  const out = new Uint8Array(all.length), box = boxOf(where, size.width, 1);
  if (!box) return out;
  // Two windows of `reach` see no further than this, so the part gives the same as the whole.
  const area = within(wider(box, 2 * reach + 2), size), part: Size = { width: area.right - area.left, height: area.bottom - area.top }, from = cutCover(all, size.width, area), least = new Uint8Array(from.length).fill(255);
  for (const way of DIRECTIONS) {
    const ground = along(along(from, part, reach, way, !isLight), part, reach, way, isLight);
    for (let p = 0; p < least.length; p += 1) least[p] = Math.min(least[p]!, isLight ? from[p]! - ground[p]! : ground[p]! - from[p]!);
  }
  for (let y = 0; y < part.height; y += 1) out.set(least.subarray(y * part.width, (y + 1) * part.width), (y + area.top) * size.width + area.left);
  return out;
}

const middleOf = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
function middleIn(counts: Uint32Array, all: number): number { let value = 0; for (let seen = counts[0]!; seen <= all >> 1 && value < 255; seen += counts[value]!) value += 1; return value; }
interface Levels { readonly low: number; readonly high: number; readonly middle: number }
function levelsOf(hat: Uint8Array, allowed: Uint8Array): Levels {
  const counts = new Uint32Array(256), off = new Uint32Array(256);
  let all = 0;
  for (let p = 0; p < hat.length; p += 1) if (allowed[p]) { counts[hat[p]!]! += 1; all += 1; }
  const middle = middleIn(counts, all);
  counts.forEach((many, value) => { off[Math.abs(value - middle)]! += many; });
  const sigma = Math.max(1, 1.4826 * middleIn(off, all));
  return { middle, low: Math.max(10, middle + 2.5 * sigma), high: Math.max(20, middle + 4 * sigma) };
}

/** How far the color itself is from that of the ground around, whatever the light: a brown crumb as bright as its gray table. */
function colorHat(photo: Pixels, allowed: Uint8Array, reach: number): Uint8Array {
  const { data, height, width } = photo, side = Math.max(16, 4 * reach), cols = Math.ceil(width / side), rows = Math.ceil(height / side), grounds = [new Float32Array(cols * rows).fill(NaN), new Float32Array(cols * rows).fill(NaN)] as const;
  const colorAt = (p: number): readonly [number, number] => { const { a, b } = linearRgbToLab(SRGB8_TO_LINEAR[data[p * 4]!]!, SRGB8_TO_LINEAR[data[p * 4 + 1]!]!, SRGB8_TO_LINEAR[data[p * 4 + 2]!]!); return [a, b]; };
  for (let cell = 0; cell < cols * rows; cell += 1) {
    const left = cell % cols * side, top = Math.floor(cell / cols) * side, as: number[] = [], bs: number[] = [];
    for (let y = top; y < Math.min(height, top + side); y += 2) for (let x = left; x < Math.min(width, left + side); x += 2) if (allowed[y * width + x]) { const [a, b] = colorAt(y * width + x); as.push(a); bs.push(b); }
    if (as.length >= 16) { grounds[0][cell] = middleOf(as); grounds[1][cell] = middleOf(bs); }
  }
  for (const ground of grounds) { const usual = middleOf([...ground].filter((value) => !Number.isNaN(value))); ground.forEach((value, cell) => { if (Number.isNaN(value)) ground[cell] = usual; }); }
  const far = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const v = Math.max(0, Math.min(rows - 1, (y + 0.5) / side - 0.5)), y0 = Math.floor(v), y1 = Math.min(rows - 1, y0 + 1), fy = v - y0;
    for (let x = 0; x < width; x += 1) {
      const u = Math.max(0, Math.min(cols - 1, (x + 0.5) / side - 0.5)), x0 = Math.floor(u), x1 = Math.min(cols - 1, x0 + 1), fx = u - x0, [a, b] = colorAt(y * width + x);
      const ground = (of: Float32Array): number => (of[y0 * cols + x0]! * (1 - fx) + of[y0 * cols + x1]! * fx) * (1 - fy) + (of[y1 * cols + x0]! * (1 - fx) + of[y1 * cols + x1]! * fx) * fy;
      far[y * width + x] = Math.min(255, Math.round(Math.hypot(a - ground(grounds[0]), b - ground(grounds[1])) * COLOR));
    }
  }
  return squareHat(far, photo, reach, true);
}

const areaOf = (across: number): number => Math.ceil(Math.PI * (across / 2) ** 2 * 1.15);
interface Blobs { readonly blobs: readonly (readonly number[])[]; /** 1 on what was too large or too long: specks that ran together with sheen or grain are in it. */ readonly refused: Uint8Array }
interface Taking { readonly size: Size; readonly across: number; readonly allowed: Uint8Array; /** Taken before. */ readonly core: Uint8Array; readonly is: Uint8Array; readonly longest: number; readonly may: (mine: readonly number[]) => boolean; readonly stands: (mine: readonly number[], ring: readonly number[]) => boolean }
/** Of the patches of `is` those that are small, roughly round, not cut by the end of the ground, and stand out from a ring of it. */
function take({ across, allowed, core, is, longest, may, size: { height, width }, stands }: Taking): Blobs {
  const { components, labels } = labelComponents(is, width, height), blobs: number[][] = [], refused = new Uint8Array(is.length);
  for (const { box, id, pixels } of components) {
    if (pixels < 2) continue;
    const right = box.x + box.width, bottom = box.y + box.height, isLarge = pixels > areaOf(across) || Math.max(box.width, box.height) > across * 1.4, mine: number[] = [];
    let isCut = false, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    for (let y = box.y; y < bottom; y += 1) for (let x = box.x; x < right; x += 1) {
      const p = y * width + x;
      if (labels[p] !== id) continue;
      if (isLarge) { refused[p] = 1; continue; }
      mine.push(p); sx += x; sy += y; xx += x * x; yy += y * y; xy += x * y;
      // The end of the photo is no such cut: a crumb there is told by the sides that are left.
      if ((x > 0 && !allowed[p - 1]) || (x < width - 1 && !allowed[p + 1]) || (y > 0 && !allowed[p - width]) || (y < height - 1 && !allowed[p + width])) isCut = true;
    }
    if (isLarge || isCut || !may(mine)) continue;
    const mx = sx / pixels, my = sy / pixels, a = xx / pixels - mx * mx + 1 / 12, d = yy / pixels - my * my + 1 / 12, c = xy / pixels - mx * my, half = (a + d) / 2, root = Math.sqrt(Math.max(0, half * half - (a * d - c * c)));
    if (Math.sqrt((half + root) / Math.max(1e-6, half - root)) > longest) { for (const p of mine) refused[p] = 1; continue; }
    const ring: number[] = [];
    for (let y = Math.max(0, box.y - 3); y < Math.min(height, bottom + 3); y += 1) for (let x = Math.max(0, box.x - 3); x < Math.min(width, right + 3); x += 1) { const p = y * width + x; if (allowed[p] && !is[p] && !core[p]) ring.push(p); }
    if (ring.length >= 8 && stands(mine, ring)) blobs.push(mine);
  }
  return { blobs, refused };
}
function spreadOf(at: readonly number[], of: Uint8Array): { readonly mean: number; readonly sigma: number } {
  let sum = 0, squares = 0;
  for (const p of at) { sum += of[p]!; squares += of[p]! ** 2; }
  const mean = sum / at.length;
  return { mean, sigma: Math.sqrt(Math.max(0, squares / at.length - mean * mean)) };
}

/** Where to look, in the photo's size. */
function groundIn({ data, height, width }: Pixels, { keep, on }: SpeckAsk, across: number): Uint8Array {
  const allowed = new Uint8Array(width * height).fill(1);
  if (on) {
    // A mask of a table leaves larger crumbs out as things of their own: holes no larger than a speck belong to it.
    const { components, labels } = labelComponents(on.map((value) => (value ? 0 : 1)), width, height, 4), small = new Set(components.filter(({ pixels }) => pixels <= areaOf(across)).map(({ id }) => id));
    for (let p = 0; p < allowed.length; p += 1) if (!on[p] && !small.has(labels[p]!)) allowed[p] = 0;
  }
  // The light along the edge of a thing looks just like specks.
  const near = keep && dilate(keep, width, height, Math.max(2, Math.round(Math.max(width, height) * 0.008)));
  for (let p = 0; p < allowed.length; p += 1) if (near?.[p] || data[p * 4 + 3] !== 255) allowed[p] = 0;
  return allowed;
}

export function specksOf(whole: Pixels, how: SpeckAsk = {}): Specks {
  const across = Math.min(how.most ?? MOST_ACROSS, MOST_ACROSS, Math.max(5, Math.round(Math.max(whole.width, whole.height) * SHARE))), reach = Math.ceil(across / 2) + 1, short = Math.max(3, Math.ceil(across / 4));
  const everywhere = groundIn(whole, how, across), box = boxOf(everywhere, whole.width, 1);
  if (!box) return { spots: [], isTexture: false };
  const area = within(wider(box, 2 * reach + 2), whole), photo = cut(whole, area), allowed = cutCover(everywhere, whole.width, area), count = allowed.length, core = new Uint8Array(count), luma = new Uint8Array(count), lights = new Uint32Array(256);
  let ground = 0;
  for (let p = 0; p < count; p += 1) { luma[p] = Math.round(lumaAt(photo.data, p * 4)); if (allowed[p]) { ground += 1; lights[luma[p]!]! += 1; } }
  if (ground < 64) return { spots: [], isTexture: false };

  const isLight = how.isLight ?? middleIn(lights, ground) < 150;
  const look = (hat: Uint8Array, of: Uint8Array, way: 1 | -1, { high, low }: Pick<Levels, 'high' | 'low'>, on: Uint8Array, { completes = false, longest = 3 } = {}): Blobs => take({
    size: photo, across, allowed: on, core, longest, is: hat.map((value, p) => (on[p] && value >= low ? 1 : 0)),
    may: (mine) => { const done = mine.reduce((sum, p) => sum + core[p]!, 0); return (completes ? done * 2 < mine.length : done === 0) && mine.some((p) => hat[p]! >= high); },
    stands: (mine, ring) => { const { mean, sigma } = spreadOf(ring, of); return way * (spreadOf(mine, of).mean - mean) >= Math.max(high * 0.6, 3 * sigma); },
  });
  /** All of a look, or none of it when it took the ground's pattern for specks. */
  const isKept = ({ blobs }: Blobs, room: number): boolean => {
    if (blobs.length > MOST_SPECKS || blobs.reduce((sum, { length }) => sum + length, 0) > room * MOST_COVERED) return false;
    for (const mine of blobs) for (const p of mine) core[p] = 1;
    return true;
  };

  const hat = squareHat(luma, photo, reach, isLight), levels = levelsOf(hat, allowed), main = look(hat, luma, isLight ? 1 : -1, levels, allowed);
  if (!isKept(main, ground)) return { spots: [], isTexture: true };
  // On a patch of glare specks run together with the sheen, and are lighter or darker from one to the next: there both signs are looked for, without lines.
  const glare = main.refused.includes(1) ? square(main.refused, photo, short, true).map((value, p) => value & allowed[p]!) : null, inGlare = glare ? glare.reduce((sum, value) => sum + value, 0) : 0;
  if (glare && inGlare >= 64) for (const sign of how.isLight === undefined ? [isLight, !isLight] : [isLight]) {
    const lines = lineHat(luma, photo, short, sign, glare);
    isKept(look(lines, lines, 1, { low: levels.low * EASED, high: levels.high * EASED }, glare, { longest: 4 }), inGlare);
  }
  if (how.isLight === undefined) {
    const color = colorHat(photo, allowed, reach), own = levelsOf(color, allowed);
    isKept(look(color, color, 1, { low: Math.max(COLOR_LOW, own.low), high: Math.max(COLOR_HIGH, own.high) }, allowed), ground);
    const otherHat = squareHat(luma, photo, reach, !isLight), other = levelsOf(otherHat, allowed);
    let isSpeckled = Math.max(levels.middle, other.middle) >= SPECKLED;
    // Not the other way round: on wood, dark ones looked for second are its pores.
    if (!isSpeckled && !isLight) isSpeckled = !isKept(look(otherHat, luma, 1, other, allowed, { completes: true }), ground);
    if (!isSpeckled) isKept(pairs(isLight ? levels : other, isLight ? other : levels), ground);
  }

  function pairs(light: Levels, dark: Levels): Blobs {
    const on = glare && inGlare >= 64 ? allowed.map((value, p) => (glare[p] ? 0 : value)) : allowed, up = lineHat(luma, photo, short, true, on), down = lineHat(luma, photo, short, false, on);
    // Half of what a half must have: below that a calm ground is only noise.
    const upLow = Math.max(PAIR_LEAST / 2, light.low * PAIR), downLow = Math.max(PAIR_LEAST / 2, dark.low * PAIR), side = up.map((value, p) => (!on[p] || (value < upLow && down[p]! < downLow) ? 0 : value / upLow >= down[p]! / downLow ? 1 : 2));
    const halves = (mine: readonly number[]): readonly [number[], number[]] => [mine.filter((p) => side[p] === 1), mine.filter((p) => side[p] === 2)];
    return take({
      size: photo, across, allowed: on, core, longest: 3, is: side,
      // One half may have been taken before: then this makes the crumb whole.
      may: (mine) => { const both = halves(mine); return both.every(({ length }) => length >= 2) && !both.every((half) => half.some((p) => core[p])); },
      stands: (mine, ring) => { const [lit, shade] = halves(mine), { mean, sigma } = spreadOf(ring, luma), over = spreadOf(lit, luma).mean - mean, under = mean - spreadOf(shade, luma).mean; return over >= Math.max(PAIR_LEAST, light.high * PAIR) && under >= Math.max(PAIR_LEAST, dark.high * PAIR) && over + under >= 3 * Math.max(1, sigma); },
    });
  }
  return { isTexture: false, spots: labelComponents(core, photo.width, photo.height).components.map(({ box: { height, width, x, y } }) => ({ left: area.left + x, top: area.top + y, right: area.left + x + width, bottom: area.top + y + height })) };
}

/** Past this radius nothing is healed here; from LARGE on ground this unlike would smear, over print or the edge of a thing. */
const MOST_RADIUS = 48, LARGE = 40, UNLIKE = 10_000;
/** So many places are tried, on a spiral by the golden angle, up to so many radii and pixels away. */
const TRIED = 128, GOLDEN = 2.399963229728653, RADII = 6, FARTHEST = 192;
/** The outer part of the radius that fades out. */
const FEATHER = 0.2;

export interface NotHealed { readonly box: Box; /** At the end of the photo, too large, beside clear pixels, or no ground like it near. */ readonly why: 'edge' | 'large' | 'clear' | 'unlike' }
interface Mark { readonly x: number; readonly y: number; readonly radius: number }

function markOf({ bottom, left, right, top }: Box, long: number): Mark {
  const far = Math.hypot(right - left, bottom - top) / 2, halo = Math.max(1, Math.min(Math.round(long * 0.003), Math.ceil(far / 2)));
  return { x: Math.round((left + right - 1) / 2), y: Math.round((top + bottom - 1) / 2), radius: Math.ceil((far + halo) / (1 - FEATHER)) };
}

/** A new photo; each spot is healed or told of, and all other pixels stay. `keep`: not 0 where nothing may change. */
export function healSpots(photo: Pixels, spots: readonly Box[], keep?: Uint8Array): { readonly photo: Pixels; readonly left: readonly NotHealed[] } {
  const out: Pixels = { ...photo, data: photo.data.slice() }, marks = spots.map((box) => markOf(box, Math.max(photo.width, photo.height))), open = new Set(marks), left: NotHealed[] = [];
  marks.forEach((mark, n) => { const why = healOne(out, mark, marks, open, keep); if (why) left.push({ box: spots[n]!, why }); else open.delete(mark); });
  return { photo: out, left };
}

function healOne(photo: Pixels, mark: Mark, marks: readonly Mark[], open: ReadonlySet<Mark>, keep: Uint8Array | undefined): NotHealed['why'] | null {
  const { data, height, width } = photo, { radius, x, y } = mark, pad = radius + Math.max(2, Math.min(12, Math.ceil(radius * 0.25))), side = 2 * pad + 1, row = side * 3;
  if (radius > MOST_RADIUS) return 'large';
  if (x < pad || y < pad || x + pad >= width || y + pad >= height) return 'edge';
  if (!isSolid(photo, x, y, pad)) return 'clear';
  const from = donorOf(photo, mark, pad, marks);
  if (!from || (radius >= LARGE && from.score > UNLIKE)) return 'unlike';
  // What must be added to the donor, in linear light: known on the ground around, as smooth as can be in between. Other spots and kept things say nothing about the ground.
  const by = new Float32Array(side * row), hole = new Uint8Array(side * side), mean = [0, 0, 0], shift = ((from.y - y) * width + from.x - x) * 4, others = [...open].filter((one) => one !== mark && Math.max(Math.abs(one.x - x), Math.abs(one.y - y)) <= pad + one.radius);
  const placeOf = (p: number): readonly [number, number] => [x - pad + p % side, y - pad + Math.floor(p / side)];
  let known = 0;
  for (let p = 0; p < hole.length; p += 1) {
    const [u, v] = placeOf(p), at = (v * width + u) * 4;
    if (Math.hypot(u - x, v - y) < radius || keep?.[at / 4] || others.some((one) => Math.hypot(u - one.x, v - one.y) < one.radius)) { hole[p] = 1; continue; }
    known += 1;
    for (let c = 0; c < 3; c += 1) { by[p * 3 + c] = SRGB8_TO_LINEAR[data[at + c]!]! - SRGB8_TO_LINEAR[data[at + shift + c]!]!; mean[c]! += by[p * 3 + c]!; }
  }
  for (let p = 0; p < hole.length; p += 1) if (hole[p]) for (let c = 0; c < 3; c += 1) by[p * 3 + c] = mean[c]! / Math.max(1, known);
  const order: number[] = [], omega = Math.min(1.94, 2 / (1 + Math.sin(Math.PI / side)));
  for (const parity of [0, 1]) for (let v = 1; v < side - 1; v += 1) for (let u = 1 + ((v + parity) & 1); u < side - 1; u += 2) if (hole[v * side + u]) order.push((v * side + u) * 3);
  for (let round = 0, most = 1; round < 240 && most >= 0.000015; round += 1) {
    most = 0;
    for (const p of order) for (let k = p; k < p + 3; k += 1) { const step = omega * ((by[k - 3]! + by[k + 3]! + by[k - row]! + by[k + row]!) * 0.25 - by[k]!); by[k]! += step; most = Math.max(most, Math.abs(step)); }
  }
  for (let p = 0; p < hole.length; p += 1) {
    const [u, v] = placeOf(p), at = (v * width + u) * 4, much = Math.min(1, (radius - Math.hypot(u - x, v - y)) / (FEATHER * radius));
    if (much <= 0 || keep?.[at / 4]) continue;
    for (let c = 0; c < 3; c += 1) { const was = SRGB8_TO_LINEAR[data[at + c]!]!; data[at + c] = encodeLinear(was + (SRGB8_TO_LINEAR[data[at + shift + c]!]! + by[p * 3 + c]! - was) * much); }
  }
  return null;
}

function isSolid({ data, width }: Pixels, x: number, y: number, pad: number): boolean {
  for (let v = y - pad; v <= y + pad; v += 1) for (let u = x - pad; u <= x + pad; u += 1) if (data[(v * width + u) * 4 + 3] !== 255) return false;
  return true;
}

/** Ground near by whose surroundings are most like those of the spot, and which touches no spot, healed or not. */
function donorOf(photo: Pixels, { radius, x, y }: Mark, pad: number, marks: readonly Mark[]): { readonly x: number; readonly y: number; readonly score: number } | null {
  const { data, height, width } = photo, stride = Math.max(1, Math.ceil(pad / 12)), row = width * 4, nearest = radius * 2 + 1, farthest = Math.max(nearest, Math.min(FARTHEST, radius * RADII));
  const scoreOf = (cx: number, cy: number): number => {
    const mean = [0, 0, 0];
    let n = 0, tone = 0, lines = 0, mine = 0, theirs = 0, m = 0, contrast = 0, inner = 0;
    for (let v = -pad; v <= pad; v += stride) for (let u = -pad; u <= pad; u += stride) {
      if (Math.max(Math.abs(u), Math.abs(v)) <= radius) continue;
      const down = v === pad ? -row : row;
      n += 1;
      for (let c = 0; c < 3; c += 1) {
        const i = ((y + v) * width + x + u) * 4 + c, j = ((cy + v) * width + cx + u) * 4 + c, a = data[i]!, b = data[j]!, ax = a - (data[i + 4] ?? a), bx = b - (data[j + 4] ?? b);
        tone += (a - b) ** 2; mean[c]! += b; mine += ax * ax; theirs += bx * bx;
        // With their signs: an edge beside its place, or turned round, has the same strength.
        lines += (ax - bx) ** 2 + (a - (data[i + down] ?? a) - b + (data[j + down] ?? b)) ** 2;
      }
    }
    for (let v = -radius; v <= radius; v += stride) for (let u = -radius; u <= radius; u += stride) {
      m += 1;
      for (let c = 0; c < 3; c += 1) { const j = ((cy + v) * width + cx + u) * 4 + c; contrast += (data[j]! - mean[c]! / n) ** 2; inner += (data[j]! - data[j + 4]!) ** 2; }
    }
    // As rough as the ground around the spot, not as smooth as can be: that would leave a blurred disc. What stands out far inside of it is another speck.
    const rough = Math.sqrt(mine / n);
    return tone / n + lines / n * 1.35 + (Math.sqrt(theirs / n) - rough) ** 2 * 4 + (Math.sqrt(inner / m) - rough) ** 2 * 2 + Math.max(0, contrast / m - theirs / n * 8 - 100);
  };
  let best: { x: number; y: number; score: number } | null = null;
  for (let n = 0; n < TRIED; n += 1) {
    const far = Math.round(nearest + (farthest - nearest) * n / (TRIED - 1)), cx = x + Math.round(Math.cos(n * GOLDEN) * far), cy = y + Math.round(Math.sin(n * GOLDEN) * far);
    if (cx < pad || cy < pad || cx + pad >= width || cy + pad >= height) continue;
    // One more to the side: lines are read one pixel further right.
    if (marks.some((one) => Math.max(0, Math.abs(cx - one.x) - pad - 1) ** 2 + Math.max(0, Math.abs(cy - one.y) - pad) ** 2 < one.radius ** 2)) continue;
    const score = scoreOf(cx, cy);
    if ((!best || score < best.score) && isSolid(photo, cx, cy, pad)) best = { x: cx, y: cy, score };
  }
  return best;
}
