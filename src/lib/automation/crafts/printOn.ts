/**
 * Lays a logo or label on a thing in a photo as if it were printed there: in the perspective of a flat face, or bent around a
 * bottle or mug, in the light and grain of that very place. Every letter stays the artwork's own, so nothing has to be compared after.
 */
import { blank, isEmpty, sized, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { deltaE2000Lab, encodeLinear, SRGB8_TO_LINEAR, srgb8ToLab } from '@/lib/marketplace/color';

export type Point = readonly [number, number];
/** A picture that knows where on the canvas it lies. All places here are places on the canvas. */
export interface Placed extends Pixels { readonly left: number; readonly top: number }
/** A flat face by its corners: top left, top right, bottom right, bottom left. `ratio`: its real width by its height, when it is seen from the side. */
export interface Flat { readonly corners: readonly Point[]; readonly ratio?: number }
/** An upright round body: the middle of its upper end, the way down it (length 1), and by how many pixels its front hangs lower than its sides. */
export interface Round { readonly x: number; readonly y: number; readonly downX: number; readonly downY: number; readonly radius: number; readonly tall: number; readonly sag: number }
export interface Print {
  /** Clear wherever nothing is printed. */
  readonly layer: Placed;
  /** Above 1 the artwork is too small and gets soft. */
  readonly enlarged: number;
  /** A good part of it has nearly the color of what it lies on. */
  readonly isFaint: boolean;
}

/** Widest half-angle, in radians, a print may wrap: past it the letters are crushed. */
const WRAP = 1.15;
/** The light is read in so many cells along the short side of the print. */
const CELLS = 24;
/** In shares of red and green: further from the usual color it is an old print or a rivet, and says nothing about the light. */
const OTHER = 0.045;
/** Linear light: so much of the grain goes over into the ink, at most so far; and the least spread that lines are told by. */
const GRAIN = 0.7, MOST_GRAIN = 0.12, LEAST_SPREAD = 0.005;
/** Only on round, mostly glazed things: the tint of the thing, and the gloss that lies on top of the ink. */
const LEAST_CAST = 0.85, MOST_CAST = 1.15, GLOSS = 0.5, MOST_GLOSS = 0.1;
/** So near in color (CIEDE2000), in so much of the artwork, and it cannot be read: navy on navy was 6. */
const NEAR = 12, MUCH = 0.15;

const lumaOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const held = (v: number, least: number, most: number): number => (v < least ? least : v > most ? most : v);
function median(values: number[]): number { values.sort((a, b) => a - b); return values[values.length >> 1] ?? 0; }
/** [shift, slope]; null when all lie at one place. */
function lineOf(at: readonly number[], to: readonly number[]): readonly [number, number] | null {
  const n = at.length;
  let sx = 0, sy = 0, xx = 0, xy = 0;
  for (let i = 0; i < n; i += 1) { sx += at[i]!; sy += to[i]!; xx += at[i]! ** 2; xy += at[i]! * to[i]!; }
  const spread = n * xx - sx * sx;
  if (n < 2 || spread < 1e-9) return null;
  const slope = (n * xy - sx * sy) / spread;
  return [(sy - slope * sx) / n, slope];
}

/** The limits of `roundOf` are in pixels and were found on things of about this size. */
const EDGE = 1000;
/** The body of a bottle, mug or can from the outline of its cut-out; null when its sides are not straight and parallel, as on a cone. */
export function roundOf(thing: Placed): Round | null {
  const by = Math.min(1, EDGE / Math.max(thing.width, thing.height)), from = by < 1 ? sized(thing, { width: Math.max(1, Math.round(thing.width * by)), height: Math.max(1, Math.round(thing.height * by)) }) : thing;
  const { data, height, width } = from, times = thing.width / width, cover = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? 0 : data[(y * width + x) * 4 + 3]! / 255);
  const rows: { readonly y: number; readonly left: number; readonly right: number }[] = [], many = new Map<number, number>();
  for (let y = 0; y < height; y += 1) {
    // The longest piece of a row: beside the hole of a handle that is the body.
    let most = 0, end = 0, run = 0;
    for (let x = 0; x < width; x += 1) { run = data[(y * width + x) * 4 + 3]! >= 128 ? run + 1 : 0; if (run > most) { most = run; end = x + 1; } }
    const first = end - most, row = most ? { y: y + 0.5, left: first - cover(first - 1, y) + 1 - cover(first, y), right: end - 1 + cover(end - 1, y) + cover(end, y) } : { y: y + 0.5, left: 0, right: 0 };
    rows.push(row);
    if (most) { const wide = Math.round(row.right - row.left); many.set(wide, (many.get(wide) ?? 0) + 1); }
  }
  let body = 0, count = 0;
  for (const wide of many.keys()) { const n = (many.get(wide - 1) ?? 0) + many.get(wide)! + (many.get(wide + 1) ?? 0); if (n > count || (n === count && wide > body)) { count = n; body = wide; } }
  const least = Math.max(16, height * 0.3), room = Math.max(1.5, body * 0.02);
  if (body < 16) return null;
  let best: typeof rows = [], now: typeof rows = [], thin = 0;
  for (const row of rows) {
    const off = row.right - row.left - body;
    // Wider rows are where a handle has grown on; only narrower ones, a neck, end the body.
    if (off < -room) { thin += 1; if (thin > 2) now = []; } else if (off <= room) { thin = 0; now.push(row); if (now.length > best.length) best = now; }
  }
  const sides = (of: typeof rows) => [lineOf(of.map(({ y }) => y), of.map(({ left }) => left)), lineOf(of.map(({ y }) => y), of.map(({ right }) => right))] as const;
  const [l0, r0] = sides(best);
  if (!l0 || !r0) return null;
  const limit = 1 + body * 0.01, kept = best.filter(({ left, right, y }) => Math.abs(left - l0[0] - l0[1] * y) <= limit && Math.abs(right - r0[0] - r0[1] * y) <= limit), [l, r] = sides(kept);
  if (!l || !r || kept.length < least) return null;
  const off = Math.sqrt(kept.reduce((sum, { left, right, y }) => sum + (left - l[0] - l[1] * y) ** 2 + (right - r[0] - r[1] * y) ** 2, 0) / (2 * kept.length)), lean = (l[1] + r[1]) / 2;
  if (off > 0.75 || Math.abs(l[1] - r[1]) > 0.03 || Math.abs(lean) > Math.tan(25 * Math.PI / 180)) return null;
  const y0 = kept[0]!.y, y1 = kept.at(-1)!.y, long = Math.hypot(lean, 1), x0 = (l[0] + r[0]) / 2 + lean * y0, downX = lean / long, downY = 1 / long;
  const radius = (r[0] - l[0] + (r[1] - l[1]) * (y0 + y1) / 2) / 2 / long, tall = (y1 - y0) * long;
  if (!(radius > 0)) return null;
  const sag = sagOf((s, h) => cover(Math.floor(x0 + s * downY + h * downX), Math.floor(y0 - s * downX + h * downY)), radius, tall);
  return { x: x0 * times + thing.left, y: y0 * times + thing.top, downX, downY, radius: radius * times, tall: tall * times, sag: sag * times };
}
/** How far the foot bulges down, when it is the arc of an ellipse; else 0. A thing on a table is seen from above, so the lines around it hang the same way. */
function sagOf(cover: (s: number, h: number) => number, radius: number, tall: number): number {
  const many = held(Math.round(radius), 9, 41), ends: number[] = [], bows: number[] = [];
  for (let n = 0; n < many; n += 1) {
    const share = -0.85 + 1.7 * n / (many - 1);
    let h = tall - 2;
    const last = tall + Math.max(4, radius * 1.2);
    while (h <= last && cover(share * radius, h) >= 0.5) h += 0.25;
    if (h > last) return 0;
    ends.push(h); bows.push(Math.sqrt(1 - share * share));
  }
  const line = lineOf(bows, ends);
  if (!line) return 0;
  const [start, sag] = line, off = Math.sqrt(ends.reduce((sum, h, n) => sum + (h - start - sag * bows[n]!) ** 2, 0) / many);
  return sag >= Math.max(1.5, 0.06 * radius) && sag <= 0.9 * radius && off <= Math.max(0.6, 0.08 * sag) && Math.abs(start - tall) <= Math.max(2.5, 0.12 * radius) ? sag : 0;
}

/** A face spread out flat: `u` across and `v` down it, 0 to 1. `wide` and `tall` are its real proportions, in pixels of the photo. */
interface Spread { readonly wide: number; readonly tall: number; readonly to: (u: number, v: number) => Point; /** False where the point is not on that side of the thing. */ readonly from: (x: number, y: number, out: Float64Array) => boolean }

function roundSpread({ downX, downY, radius, sag, tall, x, y }: Round): Spread | null {
  if (!(radius > 0 && tall > 0 && sag >= 0 && sag < radius)) return null;
  return {
    // Seen from above, heights are shortened.
    wide: 2 * WRAP * radius, tall: tall / Math.sqrt(1 - (sag / radius) ** 2),
    to: (u, v) => { const angle = (u - 0.5) * 2 * WRAP, s = radius * Math.sin(angle), h = v * tall + sag * Math.cos(angle); return [x + s * downY + h * downX, y - s * downX + h * downY]; },
    from: (px, py, out) => {
      const dx = px - x, dy = py - y, share = (dx * downY - dy * downX) / radius;
      if (!(share > -1 && share < 1)) return false;
      out[0] = Math.asin(share) / (2 * WRAP) + 0.5;
      out[1] = (dx * downX + dy * downY - sag * Math.sqrt(1 - share * share)) / tall;
      return true;
    },
  };
}
function flatSpread({ corners, ratio }: Flat): Spread | null {
  const [p, q, r, s] = corners;
  if (!p || !q || !r || !s || corners.length !== 4 || !corners.flat().every(Number.isFinite)) return null;
  const isBent = corners.every((one, n) => { const before = corners[(n + 3) % 4]!, after = corners[(n + 1) % 4]!; return (one[0] - before[0]) * (after[1] - before[1]) - (one[1] - before[1]) * (after[0] - before[0]) > 0; });
  if (!isBent) return null;
  const long = (one: Point, other: Point): number => Math.hypot(one[0] - other[0], one[1] - other[1]), across = (long(p, q) + long(s, r)) / 2, down = (long(p, s) + long(q, r)) / 2;
  const sx = p[0] - q[0] + r[0] - s[0], sy = p[1] - q[1] + r[1] - s[1], x1 = q[0] - r[0], y1 = q[1] - r[1], x2 = s[0] - r[0], y2 = s[1] - r[1], under = x1 * y2 - x2 * y1;
  const g = (sx * y2 - x2 * sy) / under, h = (x1 * sy - sx * y1) / under, a = q[0] - p[0] + g * q[0], b = s[0] - p[0] + h * s[0], c = p[0], d = q[1] - p[1] + g * q[1], e = s[1] - p[1] + h * s[1], f = p[1];
  const A = e - f * h, B = c * h - b, C = b * f - c * e, D = f * g - d, E = a - c * g, F = c * d - a * f, G = d * h - e * g, H = b * g - a * h, I = a * e - b * d, way = Math.sign(a * A + b * D + c * G);
  if (![g, h].every(Number.isFinite) || way === 0) return null;
  // With a real ratio the side that is not shortened keeps its size, so no detail is lost.
  const wide = ratio && ratio > 0 ? Math.max(across, down * ratio) : across, tall = ratio && ratio > 0 ? wide / ratio : down;
  return {
    wide, tall,
    to: (u, v) => { const w = g * u + h * v + 1; return [(a * u + b * v + c) / w, (d * u + e * v + f) / w]; },
    from: (x, y, out) => { const w = G * x + H * y + I; out[0] = (A * x + B * y + C) / w; out[1] = (D * x + E * y + F) / w; return w * way > 0; },
  };
}

interface Surface {
  /** The slow light, linear. */
  readonly light: (x: number, y: number) => number;
  readonly mean: number;
  /** Mean color, linear. */
  readonly color: readonly [number, number, number];
  /** Whether a pixel is the bare thing, and no old print or line on it. */
  readonly isBare: (r: number, g: number, b: number, light: number) => boolean;
}
/** The light on the bare thing. Medians of small cells: thin old lettering does not count, and a large photo costs no more than a small one. */
function surfaceOf({ data, width }: Pixels, area: Box, isOn: (x: number, y: number) => boolean): Surface | null {
  const wide = area.right - area.left, high = area.bottom - area.top, cell = Math.max(4, Math.round(Math.min(wide, high) / CELLS)), step = Math.max(1, Math.floor(cell / 12)), across = Math.ceil(wide / cell), down = Math.ceil(high / cell);
  const some: { readonly x: number; readonly y: number; readonly r: number; readonly g: number; readonly b: number }[] = [];
  for (let y = area.top; y < area.bottom; y += step) for (let x = area.left; x < area.right; x += step) { const at = (y * width + x) * 4; if (data[at + 3] === 255 && isOn(x, y)) some.push({ x, y, r: SRGB8_TO_LINEAR[data[at]!]!, g: SRGB8_TO_LINEAR[data[at + 1]!]!, b: SRGB8_TO_LINEAR[data[at + 2]!]! }); }
  // Nearly black pixels have no color that could be trusted.
  const told = some.filter(({ b, g, r }) => r + g + b > 0.02), red = told.length ? median(told.map(({ b, g, r }) => r / (r + g + b))) : 1 / 3, green = told.length ? median(told.map(({ b, g, r }) => g / (r + g + b))) : 1 / 3;
  const isSame = (r: number, g: number, b: number): boolean => { const sum = r + g + b; return sum <= 0.02 || Math.abs(r / sum - red) + Math.abs(g / sum - green) <= OTHER; };
  const bare = some.filter(({ b, g, r }) => isSame(r, g, b)), cells = Array.from({ length: across * down }, (): number[] => []), color = [0, 0, 0] as [number, number, number];
  for (const { b, g, r, x, y } of bare) { cells[Math.floor((y - area.top) / cell) * across + Math.floor((x - area.left) / cell)]!.push(lumaOf(r, g, b)); color[0] += r / bare.length; color[1] += g / bare.length; color[2] += b / bare.length; }
  let lights = Float64Array.from(cells, (one) => (one.length >= 4 ? median(one) : -1));
  if (lights.every((one) => one < 0)) return null;
  const around = (of: Float64Array, p: number, corners: boolean): number => {
    const x = p % across, y = (p - x) / across;
    let sum = 0, all = 0;
    for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) { if (!corners && u && v) continue; const value = of[held(y + v, 0, down - 1) * across + held(x + u, 0, across - 1)]!, much = (2 - Math.abs(u)) * (2 - Math.abs(v)); if (value >= 0) { sum += value * much; all += much; } }
    return all ? sum / all : -1;
  };
  while (lights.includes(-1)) { const was = lights; lights = was.map((one, p) => (one < 0 ? around(was, p, false) : one)); }
  const soft = lights.map((_, p) => around(lights, p, true));
  const light = (x: number, y: number): number => {
    const u = held((x - area.left + 0.5) / cell - 0.5, 0, across - 1), v = held((y - area.top + 0.5) / cell - 0.5, 0, down - 1), c = Math.floor(u), r = Math.floor(v), c1 = Math.min(across - 1, c + 1), r1 = Math.min(down - 1, r + 1), fx = u - c, fy = v - r;
    return (soft[r * across + c]! * (1 - fx) + soft[r * across + c1]! * fx) * (1 - fy) + (soft[r1 * across + c]! * (1 - fx) + soft[r1 * across + c1]! * fx) * fy;
  };
  const most = 3 * Math.max(LEAST_SPREAD, 1.4826 * median(bare.map(({ b, g, r, x, y }) => Math.abs(lumaOf(r, g, b) - light(x, y)))));
  return { light, color, mean: lumaOf(...color), isBare: (r, g, b, l) => isSame(r, g, b) && Math.abs(lumaOf(r, g, b) - l) <= most };
}

/** What the thing's own grain adds at a pixel, linear; 0 on and beside old print. */
function grainAt({ data, height, width }: Pixels, x: number, y: number, light: number, isBare: Surface['isBare']): number {
  if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return 0;
  let r = 0, g = 0, b = 0;
  for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) {
    const at = ((y + v) * width + x + u) * 4, much = (2 - Math.abs(u)) * (2 - Math.abs(v)) / 16;
    if (data[at + 3] !== 255) return 0;
    r += SRGB8_TO_LINEAR[data[at]!]! * much; g += SRGB8_TO_LINEAR[data[at + 1]!]! * much; b += SRGB8_TO_LINEAR[data[at + 2]!]! * much;
  }
  const at = (y * width + x) * 4, or = SRGB8_TO_LINEAR[data[at]!]!, og = SRGB8_TO_LINEAR[data[at + 1]!]!, ob = SRGB8_TO_LINEAR[data[at + 2]!]!;
  return isBare(r, g, b, light) && isBare(or, og, ob, light) ? lumaOf(or, og, ob) - lumaOf(r, g, b) : 0;
}

/** Adds the artwork's light at a place between its pixels to `sum`, premultiplied and linear; clear past its edge. */
function tap({ data, height, width }: Pixels, x: number, y: number, sum: Float64Array): void {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  for (let v = Math.max(0, y0); v <= Math.min(height - 1, y0 + 1); v += 1) for (let u = Math.max(0, x0); u <= Math.min(width - 1, x0 + 1); u += 1) {
    const at = (v * width + u) * 4, much = (1 - Math.abs(u - x)) * (1 - Math.abs(v - y)) * data[at + 3]! / 255;
    if (much > 0) { for (let c = 0; c < 3; c += 1) sum[c]! += SRGB8_TO_LINEAR[data[at + c]!]! * much; sum[3]! += much; }
  }
}

/**
 * `on`: the photo, or better the thing cut out of it: then nothing is printed over a hand before it. `share`: how much of the face the
 * artwork fills, in its own shape; `at`: where its middle lies, in shares of the face. Null when the face or the artwork is of no use.
 */
export function printOn(on: Placed, art: Pixels, face: Flat | Round, { at = [0.5, 0.5], share = 0.6 }: { readonly at?: Point; readonly share?: number } = {}): Print | null {
  const isFlat = 'corners' in face, spread = isFlat ? flatSpread(face) : roundSpread(face);
  if (!spread || art.width < 1 || art.height < 1 || !(share > 0) || !at.every(Number.isFinite)) return null;
  const { from, tall, to, wide } = spread, times = Math.min(1, share) * Math.min(wide / art.width, tall / art.height), du = art.width * times / wide, dv = art.height * times / tall;
  const u0 = held(at[0] - du / 2, 0, 1 - du), v0 = held(at[1] - dv / 2, 0, 1 - dv), edge = Array.from({ length: 33 }, (_, n) => n / 32).flatMap((t) => [to(u0 + du * t, v0), to(u0 + du * t, v0 + dv), to(u0, v0 + dv * t), to(u0 + du, v0 + dv * t)]), xs = edge.map(([x]) => x - on.left), ys = edge.map(([, y]) => y - on.top);
  const area = within({ left: Math.min(...xs) - 1, top: Math.min(...ys) - 1, right: Math.max(...xs) + 1, bottom: Math.max(...ys) + 1 }, on);
  if (isEmpty(area)) return null;
  const uv = new Float64Array(2), surface = surfaceOf(on, area, (x, y) => from(x + 0.5 + on.left, y + 0.5 + on.top, uv) && uv[0]! >= 0 && uv[0]! <= 1 && uv[1]! >= 0 && uv[1]! <= 1);
  if (!surface) return null;
  const { color, isBare, light, mean } = surface, white = (color[0] + color[1] + color[2]) / 3, cast = color.map((one) => (isFlat ? 1 : held((one + 0.02) / (white + 0.02), LEAST_CAST, MOST_CAST)));
  // Made small first, or fine lines would flicker; a little larger than needed, for the near end of a face.
  const by = Math.min(1, times * 1.25), ink = by < 1 ? sized(art, { width: Math.max(1, Math.round(art.width * by)), height: Math.max(1, Math.round(art.height * by)) }) : art;
  const out = blank(area.right - area.left, area.bottom - area.top), sum = new Float64Array(4);
  let any = false;
  for (let y = area.top; y < area.bottom; y += 1) for (let x = area.left; x < area.right; x += 1) {
    const solid = on.data[(y * on.width + x) * 4 + 3]! / 255;
    if (!solid) continue;
    sum.fill(0);
    for (const dy of [0.25, 0.75]) for (const dx of [0.25, 0.75]) if (from(x + dx + on.left, y + dy + on.top, uv)) tap(ink, (uv[0]! - u0) / du * ink.width - 0.5, (uv[1]! - v0) / dv * ink.height - 0.5, sum);
    const much = sum[3]!, alpha = Math.round(much / 4 * solid * 255);
    if (!alpha) continue;
    const here = light(x, y), shade = mean >= 0.01 ? here / mean : 1, bright = lumaOf(sum[0]!, sum[1]!, sum[2]!) / much * shade, gloss = isFlat ? 0 : held(GLOSS * (here - mean), 0, MOST_GLOSS);
    // Grain grows with the root of the light: that of white cardboard, laid on black as it is, would be snow.
    const grain = held(GRAIN * grainAt(on, x, y, here, isBare) * Math.sqrt((bright + 0.02) / (here + 0.02)), -MOST_GRAIN, MOST_GRAIN), p = ((y - area.top) * out.width + x - area.left) * 4;
    for (let c = 0; c < 3; c += 1) out.data[p + c] = encodeLinear(sum[c]! / much * shade * cast[c]! + grain + gloss);
    out.data[p + 3] = alpha;
    any = true;
  }
  return any ? { layer: { ...out, left: area.left + on.left, top: area.top + on.top }, enlarged: times, isFaint: isFaintOn(art, color) } : null;
}

function isFaintOn({ data }: Pixels, color: readonly [number, number, number]): boolean {
  const ground = srgb8ToLab(encodeLinear(color[0]), encodeLinear(color[1]), encodeLinear(color[2])), step = Math.max(1, Math.floor(data.length / 4 / 4099)) * 4;
  let all = 0, near = 0;
  for (let at = 0; at < data.length; at += step) if (data[at + 3]! >= 128) { all += 1; if (deltaE2000Lab(srgb8ToLab(data[at]!, data[at + 1]!, data[at + 2]!), ground) <= NEAR) near += 1; }
  return all > 0 && near >= all * MUCH;
}

/** A logo on a plain card without the card, its soft edges unmixed in linear light. The same picture when it is see-through already or has no plain card. The card's color goes inside of letters, too. */
export function withoutCard(art: Pixels): Pixels {
  const { data, height, width } = art, rim: number[] = [];
  for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return art;
  for (let x = 0; x < width; x += 1) rim.push(x * 4, ((height - 1) * width + x) * 4);
  for (let y = 1; y < height - 1; y += 1) rim.push(y * width * 4, (y * width + width - 1) * 4);
  const card = [0, 1, 2].map((c) => median(rim.map((at) => data[at + c]!))), isCard = (at: number, by: number): boolean => card.every((one, c) => Math.abs(data[at + c]! - one) <= by);
  if (rim.filter((at) => isCard(at, 10)).length < rim.length * 0.85) return art;
  const ground = card.map((one) => SRGB8_TO_LINEAR[one]!), out = blank(width, height);
  let clear = 0;
  for (let at = 0; at < data.length; at += 4) {
    if (isCard(at, 4)) { clear += 1; continue; }
    // The least cover at which no color of the ink leaves its range.
    let cover = 0;
    for (let c = 0; c < 3; c += 1) { const base = ground[c]!, off = SRGB8_TO_LINEAR[data[at + c]!]! - base; cover = Math.max(cover, off < 0 ? -off / base : off > 0 ? off / (1 - base) : 0); }
    for (let c = 0; c < 3; c += 1) out.data[at + c] = encodeLinear(ground[c]! + (SRGB8_TO_LINEAR[data[at + c]!]! - ground[c]!) / cover);
    out.data[at + 3] = Math.round(cover * 255);
  }
  return clear >= width * height * 0.1 ? out : art;
}
