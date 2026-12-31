/** Takes away exactly what a mask covers: the light of the ground runs through from rim to rim, and the ground's own grain lies on it. For letters, lines and small marks on any ground, and for larger things on a soft one. */
import { oklabOf } from '@/lib/color/oklab';
import { SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';
import { CLEAR } from './clearGround';
import { withoutShade } from './lightBack';
import { nearestSet } from './maskPixels';
import type { Box, Picture } from './pictures';
import { rememberSign } from './standing';

/** Beside letters a photo holds the ringing of its JPEG and a sharpened rim, lighter than the ground: so many pixels more go along. */
const MORE = 4;
/** The ground is read this smooth, so that no grain runs on as a streak; around the hole this far. */
const SOFT = 2, ROOM = 24;
/** Rounds of settling on each size of the picture. */
const ROUNDS = 60;

type Plane = Float32Array;
interface Level { readonly width: number; readonly height: number; readonly color: Plane; /** 1 where the ground is known. */ readonly known: Uint8Array }

/** Half as large: the mean of what is known. */
function half({ color, height, known, width }: Level): Level {
  const wide = Math.ceil(width / 2), high = Math.ceil(height / 2), out = new Float32Array(wide * high * 3), is = new Uint8Array(wide * high);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    let many = 0; const sum = [0, 0, 0];
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) { const a = x * 2 + u, b = y * 2 + v, p = b * width + a; if (a < width && b < height && known[p]) { many += 1; for (let c = 0; c < 3; c += 1) sum[c]! += color[p * 3 + c]!; } }
    if (many) { is[y * wide + x] = 1; for (let c = 0; c < 3; c += 1) out[(y * wide + x) * 3 + c] = sum[c]! / many; }
  }
  return { width: wide, height: high, color: out, known: is };
}
/** Fills what is not known, from the smallest size up, so that the light runs through smoothly. */
function run(level: Level): void {
  const { color, height, known, width } = level, holes: number[] = [];
  for (let p = 0; p < known.length; p += 1) if (!known[p]) holes.push(p);
  if (!holes.length || holes.length === known.length) return;
  if (Math.max(width, height) > 4) {
    const less = half(level);
    run(less);
    for (const p of holes) {
      const u = Math.max(0, Math.min(less.width - 1, (p % width - 0.5) / 2)), v = Math.max(0, Math.min(less.height - 1, (Math.floor(p / width) - 0.5) / 2)), l = Math.floor(u), t = Math.floor(v), r = Math.min(less.width - 1, l + 1), b = Math.min(less.height - 1, t + 1), x = u - l, y = v - t;
      for (let c = 0; c < 3; c += 1) { const get = (i: number, j: number): number => less.color[(j * less.width + i) * 3 + c]!; color[p * 3 + c] = (get(l, t) * (1 - x) + get(r, t) * x) * (1 - y) + (get(l, b) * (1 - x) + get(r, b) * x) * y; }
    }
  }
  for (let round = 0; round < ROUNDS; round += 1) for (const p of holes) {
    const x = p % width, near = [x > 0 ? p - 1 : p, x < width - 1 ? p + 1 : p, p >= width ? p - width : p, p + width < known.length ? p + width : p];
    for (let c = 0; c < 3; c += 1) { const now = color[p * 3 + c]!, mean = (color[near[0]! * 3 + c]! + color[near[1]! * 3 + c]! + color[near[2]! * 3 + c]! + color[near[3]! * 3 + c]!) / 4; color[p * 3 + c] = now + 1.5 * (mean - now); }
  }
}

/** The mean of the known pixels around each. */
function smooth({ color, height, known, width }: Level, by: number): Plane {
  const sum = new Float32Array(color.length), many = new Float32Array(known.length), out = new Float32Array(color.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; for (let u = Math.max(0, x - by); u <= Math.min(width - 1, x + by); u += 1) { const q = y * width + u; if (known[q]) { many[p]! += 1; for (let c = 0; c < 3; c += 1) sum[p * 3 + c]! += color[q * 3 + c]!; } } }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; let all = 0; const own = [0, 0, 0]; for (let v = Math.max(0, y - by); v <= Math.min(height - 1, y + by); v += 1) { const q = v * width + x; all += many[q]!; for (let c = 0; c < 3; c += 1) own[c]! += sum[q * 3 + c]!; } for (let c = 0; c < 3; c += 1) out[p * 3 + c] = all ? own[c]! / all : 0; }
  return out;
}

/** The grain, light and dark but without color, beside a pixel of the hole: the same way for a whole patch, from where the ground is known and calm. */
const PATCH = 24;
function grainOf(rest: Plane, known: Uint8Array, width: number, height: number): Plane {
  const out = new Float32Array(rest.length);
  for (let top = 0; top < height; top += PATCH) for (let left = 0; left < width; left += PATCH) {
    const own: number[] = [];
    for (let y = top; y < Math.min(height, top + PATCH); y += 1) for (let x = left; x < Math.min(width, left + PATCH); x += 1) if (!known[y * width + x]) own.push(y * width + x);
    if (!own.length) continue;
    const some = own.filter((_, n) => n % Math.max(1, Math.floor(own.length / 40)) === 0), found: { readonly u: number; readonly v: number; readonly by: number }[] = [];
    for (let far = PATCH / 2; far <= PATCH * 8 && found.length < 6; far += PATCH / 2) for (let turn = 0; turn < 12; turn += 1) {
      const u = Math.round(Math.cos(turn * Math.PI / 6) * far), v = Math.round(Math.sin(turn * Math.PI / 6) * far);
      let miss = 0, by = 0;
      for (const p of some) { const x = p % width + u, y = Math.floor(p / width) + v; if (x < 0 || y < 0 || x >= width || y >= height || !known[y * width + x]) { miss += 1; continue; } const q = (y * width + x) * 3; by += rest[q]! ** 2 + rest[q + 1]! ** 2 + rest[q + 2]! ** 2; }
      if (miss <= some.length * 0.1) found.push({ u, v, by: by / (some.length - miss) });
    }
    if (!found.length) continue;
    // The calm half: the busy ones hold an edge of something.
    const { u, v } = found.sort((a, b) => a.by - b.by)[Math.floor(found.length / 3)]!;
    for (const p of own) { const x = p % width + u, y = Math.floor(p / width) + v, q = y * width + x; if (x >= 0 && y >= 0 && x < width && y < height && known[q]) { const one = (rest[q * 3]! + rest[q * 3 + 1]! + rest[q * 3 + 2]!) / 3; for (let c = 0; c < 3; c += 1) out[p * 3 + c] = one; } }
  }
  return out;
}

/** The photo without what `cover` holds, 0 to 255 for each of its pixels; what `kept` holds stays to the pixel, and is no ground to go by. `isLit`: the soft shadow round it gets its light back; not where the shadow is in the cover already. */
export function clearCover(given: Picture, cover: Uint8Array, box: Box, kept: Uint8Array | null = null, isLit = true): Picture {
  const photo = !isLit ? given : withoutShade(given, box, (p) => cover[p]! >= 40, (p) => kept !== null && kept[p]! >= CLEAR);
  const left = Math.max(0, box.left - ROOM), top = Math.max(0, box.top - ROOM), right = Math.min(photo.width, box.right + ROOM), bottom = Math.min(photo.height, box.bottom + ROOM), width = right - left, height = bottom - top, goes = new Uint8Array(width * height), color = new Float32Array(width * height * 3), at = (p: number): number => (Math.floor(p / width) + top) * photo.width + p % width + left;
  for (let p = 0; p < goes.length; p += 1) {
    const q = at(p);
    for (let c = 0; c < 3; c += 1) color[p * 3 + c] = photo.data[q * 4 + c]!;
    if (cover[q]! >= 40) for (let v = -MORE; v <= MORE; v += 1) for (let u = -MORE; u <= MORE; u += 1) { const x = p % width + u, y = Math.floor(p / width) + v; if (x >= 0 && y >= 0 && x < width && y < height) goes[y * width + x] = 1; }
  }
  const isKept = (p: number): boolean => kept !== null && kept[at(p)]! >= CLEAR, seen = (p: number): number => photo.data[at(p) * 4 + 3]!, bare = Uint8Array.from(goes, (is, p) => Number(!is && !isKept(p)));
  if (bare.reduce((sum, is) => sum + is, 0) < bare.length * 0.05) throw new Error('clear(photo, mask): that mask leaves no ground around it to go on with.');
  // Clear ground goes on as clear ground, and the color under it is none.
  const known = bare.map((is, p) => Number(is && seen(p) >= CLEAR)), from: Level = { width, height, color, known }, even: Level = { width, height, color: smooth(from, SOFT), known }, rest = new Float32Array(color.length), alpha = Array.from(goes.keys()).some((p) => seen(p) < 255) ? Float32Array.from({ length: color.length }, (_, n) => seen(Math.floor(n / 3))) : null;
  for (let p = 0; p < known.length; p += 1) if (known[p]) for (let c = 0; c < 3; c += 1) rest[p * 3 + c] = color[p * 3 + c]! - even.color[p * 3 + c]!;
  run(even);
  if (alpha) run({ width, height, color: alpha, known: bare });
  const grain = grainOf(rest, known, width, height), data = new Uint8ClampedArray(photo.data);
  for (let p = 0; p < goes.length; p += 1) {
    if (!goes[p] || isKept(p)) continue;
    const q = at(p) * 4;
    if (alpha && alpha[p * 3]! < CLEAR) { data.fill(0, q, q + 4); continue; }
    for (let c = 0; c < 3; c += 1) data[q + c] = even.color[p * 3 + c]! + grain[p * 3 + c]!;
    if (alpha) data[q + 3] = alpha[p * 3]!;
  }
  const made = { ...photo, data }, says = alpha ? null : softSays(placeLook(given, made, cover, box, kept));
  return says ? rememberSign(made, says.replace('It is', 'a thing that was to go is')) : made;
}

/*
 * Whether a filled place looks like the ground beside it. Where no way of filling fits, only the light of the ground is laid through the place: it has
 * the ground's grain, and still none of its waves, boards and stones, and where it began in a shadow it is dark there. An eye sees that at once.
 */
/** The place and so much around it, in shares of its longer side, is looked at in so many cells; what lies between cells so far apart is what the ground is made of. */
const CELLS = 120, LOOK_ROOM = 0.18, STEP = 2;
/** With less than that share of the ground's pattern a place was only filled softly: sound fillings and the ground itself had 0.55 and more on 23 grounds, soft ones 0.48 and less. */
const LOOK_SOFT = 0.5;
/** On a ground with less pattern than that a soft place is well, unless it breaks off dark along so much of its rim: then it began in the shadow of what went. */
const CALM = 0.002, HOLLOW = 0.03;
/** Fewer cells than that are a line or a letter, and nobody looks for a pattern there. */
const FEW = 80;
/** Half of the place, and four fifths of it. */
const SHARES = [0.5, 0.8];
/** Just inside its rim the place is darker than just outside by that, in steps of light, and by so many times what the ground changes a little farther out: there it breaks off. A shadow of what stays runs on, and a step larger than the last is another thing, as where a print was taken off a black bag near its edge. Fewer spots than that are strays. */
const DARKER = 0.012, OVER = 3, THING = 0.12, STRAYS = 3, /** And a shadow has the hue of its ground. */ HUE = 0.02;

export interface PlaceLook { /** How much of the ground's own pattern the place has: 1 as much as the ground beside it. */ readonly has: number; /** How strong that pattern is in the ground, in steps of light. */ readonly ground: number; /** Along how much of its rim it breaks off darker than the ground, 0 to 1. */ readonly dark: number }

export function placeLook(before: Picture, after: Picture, cover: Uint8Array, box: Box, /** What was named to stay is no ground. */ kept: Uint8Array | null = null): PlaceLook | null {
  const long = Math.max(box.right - box.left, box.bottom - box.top), room = Math.ceil(long * LOOK_ROOM) + 4, left = Math.max(0, box.left - room), top = Math.max(0, box.top - room), by = Math.max(1, Math.ceil(Math.max(Math.min(before.width, box.right + room) - left, Math.min(before.height, box.bottom + room) - top) / CELLS)), width = Math.floor((Math.min(before.width, box.right + room) - left) / by), height = Math.floor((Math.min(before.height, box.bottom + room) - top) / by), size = width * height;
  const light = new Float32Array(size), hue = new Float32Array(size * 2), much = new Float32Array(size), changed = new Float32Array(size), stays = new Uint8Array(size), { data } = after;
  for (let q = 0; q < size; q += 1) {
    let r = 0, g = 0, b = 0, goes = 0, other = 0;
    for (let v = 0; v < by; v += 1) for (let u = 0; u < by; u += 1) { const p = (top + Math.floor(q / width) * by + v) * before.width + left + q % width * by + u, at = p * 4; r += LINEAR[data[at]!]!; g += LINEAR[data[at + 1]!]!; b += LINEAR[data[at + 2]!]!; goes += cover[p]!; if (kept && kept[p]! > 0) stays[q] = 1; if (before.data[at] !== data[at] || before.data[at + 1] !== data[at + 1] || before.data[at + 2] !== data[at + 2]) other += 1; }
    const all = by * by;
    const [l, one, two] = oklabOf(r / all, g / all, b / all);
    light[q] = l; hue[q * 2] = one; hue[q * 2 + 1] = two; much[q] = goes / all / 255; changed[q] = other / all;
  }
  const cross = (q: number): readonly number[] => [q, q - STEP, q + STEP, q - STEP * width, q + STEP * width], inner: number[] = [], ground = new Uint8Array(size), rough = new Float32Array(size);
  for (let y = STEP; y < height - STEP; y += 1) for (let x = STEP; x < width - STEP; x += 1) {
    const q = y * width + x, [, a, b, c, d] = cross(q) as [number, number, number, number, number];
    rough[q] = Math.abs(light[q]! - (light[a]! + light[b]! + light[c]! + light[d]!) / 4);
    if (cross(q).every((p) => much[p]! > 0.5)) inner.push(q); else if (cross(q).every((p) => much[p]! < 0.02 && !stays[p] && changed[p]! < 0.2)) ground[q] = 1;
  }
  if (inner.length < FEW || !ground.includes(1)) return null;
  // Sky is held against sky and grass against grass: each spot of the place against what lies nearest to it, and all of it against all that lies around.
  const near = nearestSet(ground, { width, height }), beside = inner.map((q) => q + near.dx[q]! + near.dy[q]! * width), sorted = (all: readonly number[]): number[] => [...all].sort((one, other) => one - other), at = (all: readonly number[], share: number): number => all[Math.floor(all.length * share)]!;
  const own = sorted(inner.map((q) => rough[q]!)), round = sorted([...ground.keys()].filter((q) => ground[q]).map((q) => rough[q]!)), its = sorted(beside.map((q) => rough[q]!)), share = (all: readonly number[]): number => Math.min(...SHARES.map((part) => at(own, part) / Math.max(1e-6, at(all, part))));
  return { has: Math.max(share(round), share(its)), ground: at(round, SHARES[0]!), dark: brokenOff(light, hue, much, stays, width) };
}
function brokenOff(light: Float32Array, hue: Float32Array, much: Float32Array, stays: Uint8Array, width: number): number {
  let rim = 0, dark = 0;
  for (let q = 0; q < light.length; q += 1) if (much[q]! > 0.5) for (const step of [-1, 1, -width, width]) {
    const [inner, outer, far] = [q - step * 2, q + step * 3, q + step * 6] as const, isIn = (p: number): boolean => p >= 0 && p < light.length && (Math.abs(step) > 1 || Math.floor(p / width) === Math.floor(q / width));
    if (!isIn(far) || !isIn(inner) || much[q + step]! > 0.5 || much[inner]! <= 0.5 || much[outer]! > 0 || much[far]! > 0 || [1, 2, 3, 4, 5, 6].some((by) => stays[q + step * by])) continue;
    rim += 1;
    const drop = light[outer]! - light[inner]!;
    dark += Number(drop > Math.max(DARKER, OVER * Math.abs(light[far]! - light[outer]!)) && drop < THING && Math.hypot(hue[outer * 2]! - hue[inner * 2]!, hue[outer * 2 + 1]! - hue[inner * 2 + 1]!) < HUE);
  }
  return dark > STRAYS ? dark / rim : 0;
}

/** What an eye sees of a place that was only filled softly, in words for the writer of the program; null where nothing. */
export function softSays(look: PlaceLook | null): string | null {
  if (!look || look.has >= LOOK_SOFT) return null;
  if (look.ground >= CALM) return `It is not cleared: where it stood only a smooth smear lies, with ${Math.max(1, Math.round(look.has * 100)).toString()} % of the pattern that the ground has around it, for no way of filling fitted there. \`imagine\` fills that place anew.`;
  return look.dark >= HOLLOW ? 'It is not cleared: a dark hollow stays where it stood, for the filling began in its shadow. Take the shadow at its foot into the outline, too.' : null;
}
