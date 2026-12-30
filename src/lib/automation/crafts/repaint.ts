/**
 * A thing painted in another color: its light and shade stay, its gloss stays white, its chrome stays bare; and the spots a
 * painter missed. All light is linear. Pictures have straight alpha, which is what the thing covers.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { grown } from '@/lib/automation/cutTool/grown';
import { resize, type Picture, type Rgb } from '@/lib/automation/programBox/kit/pictures';
import { deltaE2000Lab, encodeLinear, linearLuma709, median, SRGB8_TO_LINEAR, srgb8ToLab } from '@/lib/marketplace/color';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

/** So much of a reflection stays. */
const GLOSS = { matte: 0.22, satin: 0.62, gloss: 1 } as const;
export type Finish = keyof typeof GLOSS;

const lightAt = (data: Pixels['data'], p: number): number => linearLuma709(SRGB8_TO_LINEAR[data[p]!]!, SRGB8_TO_LINEAR[data[p + 1]!]!, SRGB8_TO_LINEAR[data[p + 2]!]!);

// ── What is no paint ──

/** The long side on which fittings are looked for: in a large photo each edge is spread over many pixels, and none is a step. */
const EDGE = 1024;
/** Neighbors no further apart than `LINK` of 255 are one material; from `STRONG` on it is a real edge. A fitting is at most `MOST` of the thing. */
const LINK = 11, STRONG = 19, LEAST = 6, MOST = 0.065;
/** Of its outline so much must be a real edge, and so much another material; and so much of its box it fills. */
const EDGED = 0.56, OTHER = 0.55, FILLED = 0.2;
/** Squared steps of color with the light taken out: another material, and still the same gray paint. */
const OTHER_COLOR = 0.018, SAME_PAINT = 0.01;
/** Without color of its own a fitting is told by light. A little brighter is mostly a bevel, so up it takes more than down. */
const DARKER = -24, BRIGHTER = 64;
/** A groove or lit rim in gray paint is this much longer than wide; a shadow in rough paint has this much outline, squared, to a pixel. */
const LONG = 5, RAGGED = 24;

/** 255 on hinges, locks, handles and other small parts of another material, softer at their edge when the thing is large; null when there are none. */
export function fittingsIn(thing: Picture): Uint8Array | null {
  const { height, width } = thing, by = EDGE / Math.max(width, height);
  if (by >= 1) return partsOf(thing);
  const small = resize(thing, { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)), fit: 'stretch' }), found = partsOf(small);
  if (!found) return null;
  const cover: Picture = { ...small, data: new Uint8ClampedArray(found.length * 4) }, out = new Uint8Array(width * height);
  found.forEach((value, p) => { cover.data[p * 4 + 3] = value; });
  const { data } = resize(cover, { width, height, fit: 'stretch' });
  for (let p = 0; p < out.length; p += 1) out[p] = data[p * 4 + 3]!;
  return out;
}

function partsOf({ data, height, width }: Pixels): Uint8Array | null {
  const size = width * height, isThing = (p: number): boolean => data[p * 4 + 3]! >= 128;
  let area = 0;
  for (let p = 0; p < size; p += 1) if (isThing(p)) area += 1;
  const most = Math.floor(area * MOST);
  if (most < LEAST) return null;
  const queue = new Int32Array(area), seen = new Uint8Array(size);
  let out: Uint8Array | null = null;
  for (let start = 0; start < size; start += 1) {
    if (seen[start] || !isThing(start)) continue;
    let count = 1, outline = 0, strong = 0, other = 0, paint = 0, sides = 0, shadow = 0, left = width, right = 0, top = height, bottom = 0;
    seen[start] = 1; queue[0] = start;
    for (let head = 0; head < count; head += 1) {
      const p = queue[head]!, x = p % width, y = (p - x) / width, a = p * 4;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let side = 0; side < 4; side += 1) {
        const q = side === 0 ? (x > 0 ? p - 1 : -1) : side === 1 ? (x < width - 1 ? p + 1 : -1) : side === 2 ? p - width : p + width;
        if (q < 0 || q >= size || !isThing(q)) continue;
        const b = q * 4, dr = data[a]! - data[b]!, dg = data[a + 1]! - data[b + 1]!, db = data[a + 2]! - data[b + 2]!, step = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
        if (step <= LINK) { if (!seen[q]) { seen[q] = 1; queue[count] = q; count += 1; } continue; }
        if (count > most) continue;
        outline += 1;
        if (step >= STRONG) strong += 1;
        const mine = Math.max(data[a]!, data[a + 1]!, data[a + 2]!), theirs = Math.max(data[b]!, data[b + 1]!, data[b + 2]!), m = Math.max(40, mine), t = Math.max(40, theirs);
        const rg = (data[a]! - data[a + 1]!) / m - (data[b]! - data[b + 1]!) / t, bg = (data[a + 2]! - data[a + 1]!) / m - (data[b + 2]! - data[b + 1]!) / t, color = rg * rg + bg * bg;
        const isGray = mine - Math.min(data[a]!, data[a + 1]!, data[a + 2]!) <= 12, lighter = (dr + dg + db) / 3;
        if (color > OTHER_COLOR || (isGray && (lighter <= DARKER || lighter >= BRIGHTER))) other += 1;
        if (isGray && color <= SAME_PAINT && theirs - Math.min(data[b]!, data[b + 1]!, data[b + 2]!) <= 16) { paint += 1; sides |= 1 << side; if (lighter <= DARKER) shadow += 1; }
      }
    }
    const wide = right - left + 1, high = bottom - top + 1;
    if (count < LEAST || count > most || outline < 6 || strong < outline * EDGED || other < outline * OTHER || count < wide * high * FILLED) continue;
    const across = wide < high ? 0b0011 : 0b1100, isGroove = Math.min(wide, high) * LONG <= Math.max(wide, high) && (sides & across) === across && paint >= outline * OTHER;
    if (isGroove || (outline * outline > RAGGED * count && sides === 0b1111 && shadow >= outline * OTHER)) continue;
    out ??= new Uint8Array(size);
    for (let n = 0; n < count; n += 1) out[queue[n]!] = 255;
  }
  return out;
}

// ── Paint ──

/** Solid enough to say something about the paint. */
const SOLID = 192;
/** Grain is evened out over so many pixels to each side, among those no further apart in lightness; and so much of it stays. */
const REACH = 2, ROWS = REACH * 2 + 1, ALIKE = 0.048, GRAIN = 0.32;
/** Paint so many times lighter than what is there lifts grain and JPEG blocks with it: small steps shrink to `CALM`, those well past `STEP` stay. */
const LIFT = 4, CALM = 0.28, STEP = 0.07;
/** A dark paint keeps at least so much of the old shading. Above the paint so much of the room up to white is used as it is, the rest bends. */
const SHADE = 0.26, SHOULDER = 0.32;

/** The paint as it lies there, neither in gloss nor in shade: the middle of its light. */
function paintOf({ data, height, width }: Pixels, isPaint: (p: number, least: number) => boolean): { readonly light: number; readonly rgb: Rgb } | null {
  const step = Math.max(1, Math.floor(Math.sqrt(width * height / 4500))), some: number[] = [];
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) if (isPaint(y * width + x, SOLID)) some.push((y * width + x) * 4);
  for (let p = 0; p < width * height && !some.length; p += 1) if (isPaint(p, 1)) some.push(p * 4);
  if (!some.length) return null;
  some.sort((a, b) => lightAt(data, a) - lightAt(data, b));
  const from = Math.floor(some.length * 0.35), middle = some.slice(from, Math.max(from + 1, Math.ceil(some.length * 0.65)));
  const channel = (c: number): number => { const all = middle.map((p) => data[p + c]!).sort((a, b) => a - b); return SRGB8_TO_LINEAR[all[all.length >> 1]!]!; };
  return { light: lightAt(data, some[some.length >> 1]!), rgb: [channel(0), channel(1), channel(2)] };
}

/** On gray paint a reflection has no color to be told by: only a crest that rises softly on both sides is one, and a lit plane is not. */
function crestAt({ data, height, width }: Pixels, isPaint: (p: number, least: number) => boolean, p: number, light: number): number {
  const reach = Math.max(3, Math.min(12, Math.floor(Math.min(width, height) / 45))), x = p % width, y = (p - x) / width;
  let most = 0;
  for (const [at, long, by] of [[x, width, 1], [y, height, width]] as const) {
    const a = p - reach * by, b = p + reach * by;
    if (at < reach || at + reach >= long || !isPaint(a, SOLID) || !isPaint(b, SOLID)) continue;
    const rise = light - Math.max(lightAt(data, a * 4), lightAt(data, b * 4)), near = Math.min(lightAt(data, (p - by) * 4), lightAt(data, (p + by) * 4));
    if (rise > 0.022 && light - near < rise * 0.55) most = Math.max(most, rise);
  }
  return most;
}

/** `to` is what the paint shows where it is neither in gloss nor in shade. `keep`: 255 where nothing is painted; without it, the fittings. */
export function repainted<T extends Picture>(thing: T, to: Rgb, { finish = 'gloss', keep = fittingsIn(thing) }: { readonly finish?: Finish; readonly keep?: Uint8Array | null } = {}): T {
  const { data, height, width } = thing, isPaint = (p: number, least: number): boolean => data[p * 4 + 3]! >= least && !keep?.[p], old = paintOf(thing, isPaint);
  if (!old) return thing;
  const [tr, tg, tb] = to.map((value) => SRGB8_TO_LINEAR[Math.round(value)]!) as [number, number, number], most = Math.max(tr, tg, tb), light = linearLuma709(tr, tg, tb), top = Math.cbrt(most), was = Math.cbrt(old.light);
  // Along one ray of linear light the hue stays the same, however dark it gets.
  const [rr, rg, rb] = most ? [tr / most, tg / most, tb / most] : [1, 1, 1];
  const shading = Math.max(SHADE, Math.min(1, Math.cbrt(light) / Math.max(was, 0.04))) / Math.cbrt(linearLuma709(rr, rg, rb)), isLifted = light > Math.max(0.004, old.light) * LIFT;
  const [or, og, ob] = old.rgb, mean = (or + og + ob) / 3, cr = or - mean, cg = og - mean, cb = ob - mean, chroma = cr * cr + cg * cg + cb * cb, hasColor = chroma > 0.00014 && chroma > (mean * 0.12) ** 2;
  const least = Math.max(0.008, old.light * 0.06), shoulder = top + (1 - top) * SHOULDER, bend = 1 - shoulder, out = data.slice(), rows = isLifted ? new Float64Array(width * ROWS) : null;
  const load = (y: number): void => { if (rows && y < height) for (let x = 0; x < width; x += 1) rows[(y % ROWS) * width + x] = Math.cbrt(lightAt(data, (y * width + x) * 4)); };
  const evened = (x: number, y: number, own: number): number => {
    let sum = own * 2, all = 2;
    for (let v = Math.max(0, y - REACH); v <= Math.min(height - 1, y + REACH); v += 1) for (let u = Math.max(0, x - REACH); u <= Math.min(width - 1, x + REACH); u += 1) {
      if ((u === x && v === y) || !isPaint(v * width + u, SOLID)) continue;
      const other = rows![(v % ROWS) * width + u]!, off = Math.abs(other - own);
      if (off < ALIKE) { const w = (1 - off / ALIKE) / (1 + Math.abs(u - x) + Math.abs(v - y)); sum += other * w; all += w; }
    }
    return sum / all + (own - sum / all) * GRAIN;
  };
  for (let y = 0; y < REACH; y += 1) load(y);
  for (let y = 0; y < height; y += 1) {
    load(y + REACH);
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x, at = p * 4, much = 1 - (keep?.[p] ?? 0) / 255;
      if (!data[at + 3] || much === 0) continue;
      const r = SRGB8_TO_LINEAR[data[at]!]!, g = SRGB8_TO_LINEAR[data[at + 1]!]!, b = SRGB8_TO_LINEAR[data[at + 2]!]!, all = linearLuma709(r, g, b);
      let gloss = 0;
      if (hasColor && all > old.light) {
        // Paint in some light, and white on top of it: only where all three channels agree on that.
        const lit = Math.max(0, (cr * r + cg * g + cb * b) / chroma), white = (r + g + b) / 3 - lit * mean, off = Math.max(Math.abs(r - lit * or - white), Math.abs(g - lit * og - white), Math.abs(b - lit * ob - white));
        if (off <= 0.012 + all * 0.035 && lit >= 0.45) gloss = Math.min(r, g, b, Math.max(0, white - least));
      } else if (!hasColor && all > old.light + 0.085 && Math.max(r, g, b) - Math.min(r, g, b) < 0.055) gloss = crestAt(thing, isPaint, p, all);
      let shade = Math.cbrt(Math.max(0, all - gloss));
      if (isLifted && gloss === 0) shade = evened(x, y, shade);
      const by = shade - was, wanted = top + by * shading * (isLifted ? CALM + (1 - CALM) * -Math.expm1(-Math.abs(by) / STEP) : 1);
      const lightness = Math.max(0, wanted <= shoulder ? wanted : bend > 0 ? shoulder + bend * -Math.expm1((shoulder - wanted) / bend) : 1), white = gloss * GLOSS[finish], paint = lightness ** 3 * (1 - white);
      out[at] = encodeLinear(r + much * (rr * paint + white - r));
      out[at + 1] = encodeLinear(g + much * (rg * paint + white - g));
      out[at + 2] = encodeLinear(b + much * (rb * paint + white - b));
    }
  }
  return { ...thing, data: out };
}

// ── What was missed ──

/** Nearer than this (CIEDE2000) it still reads as the old paint. Fewer pixels together are the soft edge of a gap; fewer changed ones do not tell what the old paint was. */
const STILL = 8, TOGETHER = 9, TELLING = 32;
/** So many changed pixels are asked for the old color, at most. */
const ASKED = 20_000;

/**
 * 1 on spots that had the color of what was painted and still have it, one pixel wider, so that whoever paints them takes their
 * soft rim along; null when there are none. `changed`: 1 where the two differ. Looked at are only those places and what they enclose.
 */
export function unpainted(before: Pixels, after: Pixels, changed: Uint8Array, keep: Uint8Array | null = null): Uint8Array | null {
  const { height, width } = before;
  if (after.width !== width || after.height !== height) return null;
  let left = width, top = height, right = 0, bottom = 0, count = 0;
  for (let p = 0; p < changed.length; p += 1) if (changed[p]) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = y + 1; count += 1; }
  if (count < TELLING) return null;
  const w = right - left, h = bottom - top, at = (q: number): number => (top + Math.floor(q / w)) * width + left + q % w, same = new Uint8Array(w * h), rgb: [number[], number[], number[]] = [[], [], []], step = Math.ceil(count / ASKED);
  const labOf = ({ data }: Pixels, p: number): ReturnType<typeof srgb8ToLab> => srgb8ToLab(data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!);
  for (let q = 0, n = 0; q < same.length; q += 1) {
    const p = at(q);
    if (!changed[p]) { same[q] = 1; continue; }
    if (n % step === 0 && !keep?.[p] && deltaE2000Lab(labOf(before, p), labOf(after, p)) >= STILL) rgb.forEach((list, c) => { list.push(before.data[p * 4 + c]!); });
    n += 1;
  }
  if (rgb[0].length < TELLING) return null;
  const paint = srgb8ToLab(median(rgb[0]), median(rgb[1]), median(rgb[2])), known = new Uint8Array(1 << 24);
  const isOld = ({ data }: Pixels, p: number): boolean => { const key = data[p * 4]! << 16 | data[p * 4 + 1]! << 8 | data[p * 4 + 2]!; known[key] ||= deltaE2000Lab(paint, labOf({ width, height, data }, p)) < STILL ? 1 : 2; return known[key] === 1; };
  const { components, labels } = labelComponents(same, w, h, 4), outside = new Set(components.filter(({ touchesFrame }) => touchesFrame).map(({ id }) => id)), isIn = (q: number): boolean => !outside.has(labels[q]!) && !keep?.[at(q)];
  const old = new Uint8Array(w * h);
  for (let q = 0; q < old.length; q += 1) if (isIn(q) && isOld(after, at(q)) && isOld(before, at(q))) old[q] = 1;
  const spots = labelComponents(old, w, h), large = new Set(spots.components.filter(({ pixels }) => pixels >= TOGETHER).map(({ id }) => id));
  if (!large.size) return null;
  for (let q = 0; q < old.length; q += 1) old[q] = large.has(spots.labels[q]!) ? 1 : 0;
  const wide = grown(old, w, h, 1), out = new Uint8Array(width * height);
  for (let q = 0; q < wide.length; q += 1) if (wide[q] && isIn(q)) out[at(q)] = 1;
  return out;
}
