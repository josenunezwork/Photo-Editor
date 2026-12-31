/**
 * The light on a surface and its own color, taken apart and put together again. A shading is a mask of light alone: FULL where the surface lies in
 * its usual light, and each step of it the same share of light less or more, so that a color laid under it is that many times darker or lighter.
 */
import { asCover, isCoverGrid } from '@/lib/automation/programBox/kit/grids';
import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import { checkedPicture, inRange, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { eachWithLight } from '@/lib/automation/programBox/kit/surface';
import { thingTone } from '@/lib/automation/programBox/kit/thingTone';
import { linearRgbToOklab, linearToSrgb, SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';

import { readHow } from './pixelFilters';

/** Half of what a mask holds: the folds and the shade of a surface lie below it, its lit side and a gleam above. */
const FULL = 128;
/** A color under a shading, and the color that gives a pixel under it: for each shading and each value of red, green or blue. */
const LAID = new Uint8Array(65_536), BACK = new Uint8Array(65_536);
for (let shade = 0; shade < 256; shade += 1) for (let value = 0; value < 256; value += 1) {
  LAID[shade << 8 | value] = Math.min(255, Math.round(value * shade / FULL));
  BACK[shade << 8 | value] = shade ? Math.min(255, Math.round(value * FULL / shade)) : value ? 255 : 0;
}

/** How light a color is as an eye weighs it, 0 to 1, read off a table: the cube root of its light, along the square root, where that curve is nearly straight. And the gray of 0 to 255 that is so light. */
const FINE = 16_384, RED = Float32Array.from(LINEAR, (one) => one * 0.2126), GREEN = Float32Array.from(LINEAR, (one) => one * 0.7152), BLUE = Float32Array.from(LINEAR, (one) => one * 0.0722);
const LIGHTS = Float32Array.from({ length: FINE + 1 }, (_, n) => Math.cbrt((n / FINE) ** 2)), SHOWN = Float32Array.from({ length: FINE + 1 }, (_, n) => 255 * linearToSrgb((n / FINE) ** 3));
const lightOf = (r: number, g: number, b: number): number => LIGHTS[(Math.sqrt(RED[r]! + GREEN[g]! + BLUE[b]!) * FINE + 0.5) | 0]!;
/** The step of FINE that a light falls on: all that is reckoned of a light is reckoned of its step, so that the same light is the same number wherever it is asked for. */
const stepOf = (light: number): number => (Math.min(1, Math.max(0, light)) * FINE + 0.5) | 0;
const labOf = (r: number, g: number, b: number): readonly [number, number, number] => { const { a, b: blue, l } = linearRgbToOklab(LINEAR[r]!, LINEAR[g]!, LINEAR[b]!); return [l, a, blue]; };

/** So many pixels tell the color of a surface, and so many of them, in shares, are no lighter than its lit side, as the kit tells that side; a pixel that is at least so solid is whole. */
const SAMPLES = 24_000, LIT = 0.98, WHOLE = 200;
/** Half of a surface lies in more light than this and half in less: in that light its color is the one a person names, and a new color laid under its light comes out as it was asked for. */
const USUAL = 0.5;
/** Under print the light is that of the cloth around it, carried over in cells of so many pixels. */
const CELL = 4;
/** Up to this many pixels on its shorter side the kit looks around a pixel for its light as far as a share of that side, and no farther beyond (kit/surface.ts): a larger surface is read on a copy no larger than this, so that the same share of it lies around each pixel as in a small one, in a part of the time. */
const LARGEST = 1536;
/** A light is told to this part of a step before it is rounded, so that two pixels in the same light get the same step; and whether a color is the surface's own is asked once for each of so many shades of red, green and blue. */
const TOLD = 64, SHADES = 6;
/** Between two steps a soft light has both, mixed by the place, the same for the same place: rounded all one way it would show its steps. */
const mixed = (pixel: number): number => ((Math.imul(pixel ^ (pixel >>> 13), 0x9e3779b1) ^ (pixel * 0x85ebca6b)) >>> 8) / 16_777_216 - 0.5;

function said(value: unknown): string {
  if (value instanceof Mask) return 'a mask';
  if (Array.isArray(value)) return `the list [${value.slice(0, 4).map(String).join(', ')}${value.length > 4 ? ', …' : ''}]`;
  if (typeof value === 'string') return `the text “${value.slice(0, 40)}”`;
  if (typeof value === 'object' && value !== null) return 'data' in value ? (value as { data?: ArrayLike<number> }).data instanceof Uint8ClampedArray ? 'a picture' : 'a grid whose data does not fit its width and height' : `{${Object.keys(value).slice(0, 4).join(', ')}}`;
  return String(value);
}

function pictureIn(picture: unknown, call: string): Picture {
  const of = checkedPicture(picture as Picture);
  if (!of.width || !of.height) throw new Error(`${call}: this picture is empty, so there is no light and no color in it. Give one that has a width and a height.`);
  return of;
}

const sizeText = ({ height, width }: { readonly width: number; readonly height: number }): string => `${width.toString()} by ${height.toString()} pixels`;

/** Every cell gets a light: its own where some of it is known, else that of the cells around it, from ever farther. */
function carriedOver(sums: Float32Array, counts: Float32Array, wide: number, high: number): Float32Array {
  const out = new Float32Array(wide * high);
  if (wide === 1 && high === 1) { out[0] = counts[0] ? sums[0]! / counts[0] : FULL; return out; }
  const w = Math.ceil(wide / 2), h = Math.ceil(high / 2), lessSums = new Float32Array(w * h), lessCounts = new Float32Array(w * h);
  for (let y = 0, p = 0; y < high; y += 1) for (let x = 0, to = (y >> 1) * w; x < wide; x += 1, p += 1) { lessSums[to + (x >> 1)]! += sums[p]!; lessCounts[to + (x >> 1)]! += counts[p]!; }
  const less = carriedOver(lessSums, lessCounts, w, h);
  for (let y = 0, p = 0; y < high; y += 1) {
    const v = Math.max(0, (y + 0.5) / 2 - 0.5), top = Math.min(h - 1, v | 0), down = v - top, above = top * w, below = Math.min(h - 1, top + 1) * w;
    for (let x = 0; x < wide; x += 1, p += 1) {
      if (counts[p]) { out[p] = sums[p]! / counts[p]; continue; }
      const u = Math.max(0, (x + 0.5) / 2 - 0.5), left = Math.min(w - 1, u | 0), across = u - left, right = Math.min(w - 1, left + 1);
      out[p] = (less[above + left]! * (1 - across) + less[above + right]! * across) * (1 - down) + (less[below + left]! * (1 - across) + less[below + right]! * across) * down;
    }
  }
  return out;
}

/**
 * What the kit leaves beside the light around a pixel is the texture of the stuff: its grain, and its thin creases with it. A crease holds together and
 * grain does not: so the mean of that rest over three by three pixels goes back into the light, as far as it stands out of what grain alone comes to there.
 */
const HOLDS = 1.6;
function creasesBack(light: Float32Array, rest: Float32Array, isKnown: Uint8Array, wide: number, high: number): void {
  const across = new Float32Array(wide * high), mean = new Float32Array(wide * high), grain: number[] = [];
  for (let y = 0, q = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1, q += 1) across[q] = (x ? rest[q - 1]! : 0) + rest[q]! + (x < wide - 1 ? rest[q + 1]! : 0);
  for (let q = 0; q < mean.length; q += 1) mean[q] = ((q >= wide ? across[q - wide]! : 0) + across[q]! + (q + wide < mean.length ? across[q + wide]! : 0)) / 9;
  for (let q = 0, every = Math.max(1, Math.floor(mean.length / 50_000)); q < mean.length; q += every) if (isKnown[q]) grain.push(Math.abs(rest[q]! - mean[q]!));
  const least = HOLDS * (grain.sort((one, other) => one - other)[grain.length >> 1] ?? 0);
  for (let q = 0; q < mean.length; q += 1) { const held = mean[q]!, strong = held * held; if (isKnown[q] && strong) light[q]! += held * strong / (strong + least * least); }
}

/** A grid of numbers read between its cells, their middles at the halves. */
function readBetween(grid: Float32Array, wide: number, high: number, x: number, y: number): number {
  const u = Math.min(wide - 1, Math.max(0, x)), v = Math.min(high - 1, Math.max(0, y)), left = u | 0, top = v | 0, right = Math.min(wide - 1, left + 1), below = Math.min(high - 1, top + 1) * wide, above = top * wide;
  const upper = grid[above + left]! + (grid[above + right]! - grid[above + left]!) * (u - left), lower = grid[below + left]! + (grid[below + right]! - grid[below + left]!) * (u - left);
  return upper + (lower - upper) * (v - top);
}

interface Place { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
/** A place of the picture as a small picture of its own: each of its pixels the mean of `by` by `by` of the picture's, each as far as it is solid and covered. */
function smallCopy({ data, width }: Picture, cover: Uint8Array | undefined, { bottom, left, right, top }: Place, by: number): { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number } {
  const wide = Math.ceil((right - left) / by), high = Math.ceil((bottom - top) / by), out = new Uint8ClampedArray(wide * high * 4), sums = new Int32Array(wide * 4);
  for (let y = top; y < bottom; y += 1) {
    for (let cell = 0, x = left, p = y * width + left, at = p * 4; cell < wide * 4; cell += 4) for (const end = Math.min(right, x + by); x < end; x += 1, p += 1, at += 4) {
      const solid = cover ? Math.round(data[at + 3]! * cover[p]! / 255) : data[at + 3]!;
      if (solid === 255) { sums[cell]! += data[at]! * 255; sums[cell + 1]! += data[at + 1]! * 255; sums[cell + 2]! += data[at + 2]! * 255; sums[cell + 3]! += 255; }
      else if (solid) { sums[cell]! += data[at]! * solid; sums[cell + 1]! += data[at + 1]! * solid; sums[cell + 2]! += data[at + 2]! * solid; sums[cell + 3]! += solid; }
    }
    if ((y - top + 1) % by && y < bottom - 1) continue;
    const row = Math.floor((y - top) / by), rows = y - top + 1 - row * by;
    for (let cell = 0, to = row * wide * 4; cell < wide * 4; cell += 4, to += 4) {
      const solid = sums[cell + 3]!;
      if (solid) { out[to] = sums[cell]! / solid; out[to + 1] = sums[cell + 1]! / solid; out[to + 2] = sums[cell + 2]! / solid; out[to + 3] = solid / (rows * (Math.min(right - left, (cell / 4 + 1) * by) - cell / 4 * by)); }
      sums.fill(0, cell, cell + 4);
    }
  }
  return { data: out, width: wide, height: high };
}

/** The light on a surface for each pixel of its picture, FULL where no light is told: outside of the mask and where the picture is clear. */
function lightAlone(of: Picture, mask: unknown, call: string): Uint8Array {
  const { data, height, width } = of, out = new Uint8Array(width * height).fill(FULL);
  if ((mask instanceof Mask || isCoverGrid(mask)) && ((mask as Mask).width !== width || (mask as Mask).height !== height)) throw new Error(`${call}: this mask is ${sizeText(mask as Mask)} and the picture ${sizeText(of)}. A mask belongs to the picture it was made of: make it of this picture, or bring both to one size first.`);
  const place = mask === undefined || mask === null ? null : maskOf(of, mask), cover = place?.data, box = place?.box ?? { left: 0, top: 0, right: width, bottom: height }, wide = box.right - box.left, high = box.bottom - box.top;
  const nothing = (): Error => new Error(`${call}: nothing of the picture is painted there, so there is no light to read. Give a mask that covers a part of it, or leave the mask out for all of it.`);
  if (!wide) throw nothing();
  const less = Math.ceil(Math.min(wide, high) / LARGEST), part = less === 1 && !cover ? of : smallCopy(of, cover, box, less), { data: seen, height: h, width: w } = part;
  const step = Math.max(1, Math.ceil(Math.sqrt(w * h / SAMPLES))), some: number[] = [];
  for (const [by, least] of [[step, WHOLE], [step, 1], [1, 1]] as const) { if (some.length) break; for (let y = by >> 1; y < h && some.length < SAMPLES; y += by) for (let x = by >> 1, at = (y * w + x) * 4; x < w && some.length < SAMPLES; x += by, at += by * 4) if (seen[at + 3]! >= least) some.push(at); }
  if (!some.length) throw nothing();
  const samples = new Uint8ClampedArray(some.length * 4);
  some.forEach((at, n) => { samples.set(seen.subarray(at, at + 3), n * 4); samples[n * 4 + 3] = 255; });
  const { isIn } = thingTone(samples, labOf), lights = Float64Array.from(some.filter((at) => isIn(labOf(seen[at]!, seen[at + 1]!, seen[at + 2]!))), (at) => lightOf(seen[at]!, seen[at + 1]!, seen[at + 2]!)).sort();
  const lit = lights[Math.min(lights.length - 1, Math.floor(lights.length * LIT))]!;
  const spare = 8 - SHADES, known = new Uint8Array(1 << SHADES * 3), isOwn = (r: number, g: number, b: number): number => { const key = (r >> spare) << SHADES * 2 | (g >> spare) << SHADES | b >> spare; if (!known[key]) known[key] = isIn(labOf(r, g, b)) ? 2 : 1; return known[key]! - 1; };
  const light = new Float32Array(w * h), rest = new Float32Array(w * h), isKnown = new Uint8Array(w * h);
  let holes = 0;
  eachWithLight(part, (r, g, b, into, at) => { into[at] = lightOf(r, g, b); into[at + 1] = isOwn(r, g, b); }, lit, (pixel, own, at, around) => { if (own[at + 1]) { light[pixel] = around; rest[pixel] = own[at]! - around; isKnown[pixel] = 1; } else holes += 1; });
  creasesBack(light, rest, isKnown, w, h);
  // The usual light of the surface is told as FULL: in that light a color is its own.
  const every = Math.max(1, Math.floor(light.length / SAMPLES)), soft = Float32Array.from({ length: Math.ceil(light.length / every) }, (_, n) => (isKnown[n * every] ? light[n * every]! : -1)).filter((one) => one >= 0).sort();
  const full = SHOWN[stepOf(soft[Math.min(soft.length - 1, Math.floor(soft.length * USUAL))] ?? lit)]!, told = Float32Array.from(SHOWN, (shown) => (full ? Math.min(254.5, Math.max(1, Math.round(FULL * shown / full * TOLD) / TOLD)) : FULL));
  for (let q = 0; q < light.length; q += 1) light[q] = isKnown[q] ? told[stepOf(light[q]!)]! : 0;
  // Under print the light is that of the cloth around it; and read between the pixels of a small copy, every one of them needs a light.
  if (holes || less > 1) {
    const cells = Math.ceil(w / CELL), rows = Math.ceil(h / CELL), sums = new Float32Array(cells * rows), counts = new Float32Array(cells * rows);
    for (let y = 0, q = 0; y < h; y += 1) for (let x = 0, cell = Math.floor(y / CELL) * cells; x < w; x += 1, q += 1) if (light[q]) { sums[cell + Math.floor(x / CELL)]! += light[q]!; counts[cell + Math.floor(x / CELL)]! += 1; }
    const under = carriedOver(sums, counts, cells, rows);
    for (let y = 0, q = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, q += 1) if (!light[q]) light[q] = readBetween(under, cells, rows, (x + 0.5) / CELL - 0.5, (y + 0.5) / CELL - 0.5);
  }
  const lefts = Int32Array.from({ length: wide }, (_, x) => Math.min(w - 1, Math.max(0, (x + 0.5) / less - 0.5) | 0)), shares = Float32Array.from(lefts, (left, x) => Math.max(0, (x + 0.5) / less - 0.5) - left), line = new Float32Array(w + 1);
  for (let v = 0; v < high; v += 1) {
    const down = Math.max(0, (v + 0.5) / less - 0.5), above = Math.min(h - 1, down | 0) * w, below = Math.min((h - 1) * w, above + w), share = down - above / w;
    for (let n = 0; n < w; n += 1) line[n] = light[above + n]! + (light[below + n]! - light[above + n]!) * share;
    line[w] = line[w - 1]!;
    for (let x = 0, p = (v + box.top) * width + box.left; x < wide; x += 1, p += 1) {
      const solid = cover ? cover[p]! : 255, left = lefts[x]!, here = line[left]! + (line[left + 1]! - line[left]!) * shares[x]!;
      if (!solid || !data[p * 4 + 3] || !here) continue;
      // Between 1 and 254.5 as every light is told, a half up or down still is a step of the mask. And it is at least what the pixel itself shows, for nothing is lighter than white in its light: so the color under it never burns out, and the picture comes back.
      const at = p * 4, r = data[at]!, g = data[at + 1]!, b = data[at + 2]!, given = (here + mixed(p) + 0.5) | 0, least = ((FULL * Math.max(r, g, b) + 254) / 255) | 0, lightStep = Math.max(least, given);
      out[p] = solid === 255 ? lightStep : Math.round(FULL + (lightStep - FULL) * solid / 255);
    }
  }
  return out;
}

/** The light alone on a surface, as a mask: 128 where the picture, or what a `mask` covers of it, lies in its usual light, less in its folds and shade, and more, up to 255 for twice the light, on its lit side and where it gleams; the color of the surface, a large print on it and its fine grain are not in it, small specks and coarse threads leave a trace, and what the mask leaves out is 128. */
function shadingOf(picture: Picture, mask?: unknown, how?: undefined): Mask {
  readHow(how, [], 'shadingOf(picture, mask)');
  const of = pictureIn(picture, 'shadingOf(picture, mask)');
  return new Mask(of, lightAlone(of, mask, 'shadingOf(picture, mask)'));
}

/** The picture with its light taken out, where a `mask` covers it or all of it: the surface in its own even color, with its print and its fine grain, as it looks in its usual light, a little grayer where it gleamed and stronger where it lay in deep shade; `relit` with the `shadingOf` the same picture and mask makes the picture of it again. */
function flatColor(picture: Picture, mask?: unknown, how?: undefined): Picture {
  readHow(how, [], 'flatColor(picture, mask)');
  const of = pictureIn(picture, 'flatColor(picture, mask)'), { data } = of, shade = lightAlone(of, mask, 'flatColor(picture, mask)'), out = data.slice();
  for (let p = 0, at = 0; p < shade.length; p += 1, at += 4) {
    const row = shade[p]! << 8;
    if (row === FULL << 8) continue;
    out[at] = BACK[row | data[at]!]!; out[at + 1] = BACK[row | data[at + 1]!]!; out[at + 2] = BACK[row | data[at + 2]!]!;
  }
  return { ...of, data: out };
}

/**
 * A light cloth under a light that is more than its usual one would come out lighter than white, and its folds would be gone there. So where its lit side
 * goes past white, what it gives at each value is drawn together from where that begins to matter, the more the farther it goes; where nothing goes past
 * white, as when a picture is put together again, each value is what the shading says, to the step.
 */
function drawnTogether(of: Picture, shade: ArrayLike<number>): Uint8Array | null {
  const { data } = of, counts = new Uint32Array(512);
  let many = 0;
  for (let p = 0, at = 0; p < shade.length; p += 1, at += 4) {
    if (shade[p] === FULL || !data[at + 3]) continue;
    counts[Math.min(511, Math.round(Math.max(data[at]!, data[at + 1]!, data[at + 2]!) * shade[p]! / FULL))]! += 1; many += 1;
  }
  let top = 0;
  for (let sum = 0; top < 511 && sum + counts[top]! <= many * LIT; top += 1) sum += counts[top]!;
  if (top <= 255) return null;
  const from = 255 * 255 / top, room = 255 - from, long = top - from, bend = long * room / (long - room);
  return Uint8Array.from({ length: 512 }, (_, value) => Math.min(255, Math.round(value <= from ? value : from + (value - from) / (1 + (value - from) / bend))));
}

/** A picture of color with a light laid on it, as `shadingOf` gives one, a mask of the same size: each pixel as many times darker or lighter as the shading says there, 128 leaving it as it is, 64 half as light and 255 twice; so a new cloth takes the folds of the old one, a light cloth too, whose lit side is held under white, and `relit(flatColor(picture), shadingOf(picture))` is the picture again to one step of 255. */
function relit(colorPicture: Picture, shading: unknown, how?: undefined): Picture {
  const call = 'relit(colorPicture, shading)';
  readHow(how, [], call);
  if (colorPicture instanceof Mask) throw new Error(`${call}: the picture of color comes first and the shading second; here a mask comes first.`);
  const of = pictureIn(colorPicture, call), { data } = of, own = shading instanceof Mask ? shading : asCover(shading);
  if (!own) throw new Error(`${call}: the shading is a mask as shadingOf gives it, or a grid {width, height, data} with one number for each pixel, 128 where the color stays as it is; this is ${said(shading)}.`);
  if (own.width !== of.width || own.height !== of.height) throw new Error(`${call}: the color picture is ${sizeText(of)} and the shading ${sizeText(own)}. They must be of one size: bring the color picture to the size of the shading first.`);
  const shade = own.data, out = data.slice(), held = drawnTogether(of, shade);
  for (let p = 0, at = 0; p < shade.length; p += 1, at += 4) {
    const row = shade[p]! << 8;
    if (row === FULL << 8) continue;
    if (held) { for (let c = 0; c < 3; c += 1) out[at + c] = held[Math.round(data[at + c]! * shade[p]! / FULL)]!; continue; }
    out[at] = LAID[row | data[at]!]!; out[at + 1] = LAID[row | data[at + 1]!]!; out[at + 2] = LAID[row | data[at + 2]!]!;
  }
  return { ...of, data: out };
}

/** One pass of a box of that radius, with a part of a pixel at both its ends, along the rows; at the edge of the picture its last pixel goes on. Red, green and blue alone where `channels` is 3. */
function softAcross(from: Uint8Array | Uint8ClampedArray, to: Uint8Array, width: number, height: number, radius: number, channels: number): void {
  const whole = Math.floor(radius), part = radius - whole, by = 1 / (2 * radius + 1), lead = (whole + 1) * 4, lag = whole * 4, last = (width - 1) * 4, inside = width - whole - 1;
  for (let y = 0; y < height; y += 1) for (let c = 0; c < channels; c += 1) {
    const row = y * width * 4 + c;
    let sum = from[row]! * (whole + 1), x = 0, at = row;
    for (let n = 1; n <= whole; n += 1) sum += from[row + Math.min(last, n * 4)]!;
    for (let turn = 0; turn < 2; turn += 1) {
      // Near the two edges every place is asked whether it still lies in the picture; between them none has to be.
      for (const end = turn ? width : Math.min(whole + 1, width); x < end; x += 1, at += 4) { const ahead = from[row + Math.min(last, x * 4 + lead)]!; to[at] = (sum + part * (from[row + Math.max(0, x * 4 - lead)]! + ahead)) * by + 0.5; sum += ahead - from[row + Math.max(0, x * 4 - lag)]!; }
      if (!turn) for (; x < inside; x += 1, at += 4) { const ahead = from[at + lead]!; to[at] = (sum + part * (from[at - lead]! + ahead)) * by + 0.5; sum += ahead - from[at - lag]!; }
    }
  }
}
/** The same down the columns, row by row. */
function softDown(from: Uint8Array, to: Uint8Array, width: number, height: number, radius: number, channels: number): void {
  const whole = Math.floor(radius), part = radius - whole, by = 1 / (2 * radius + 1), wide = width * 4, sums = new Int32Array(wide), rowAt = (y: number): number => Math.min(height - 1, Math.max(0, y)) * wide;
  for (let n = -whole; n <= whole; n += 1) for (let i = 0, row = rowAt(n); i < wide; i += 1) sums[i]! += from[row + i]!;
  for (let y = 0; y < height; y += 1) {
    const above = rowAt(y - whole - 1) - y * wide, below = rowAt(y + whole + 1) - y * wide, leaving = rowAt(y - whole) - y * wide;
    for (let i = 0, at = y * wide; i < wide; i += 4, at += 4) {
      const red = from[at + below]!, green = from[at + below + 1]!, blue = from[at + below + 2]!;
      to[at] = (sums[i]! + part * (from[at + above]! + red)) * by + 0.5; to[at + 1] = (sums[i + 1]! + part * (from[at + above + 1]! + green)) * by + 0.5; to[at + 2] = (sums[i + 2]! + part * (from[at + above + 2]! + blue)) * by + 0.5;
      sums[i]! += red - from[at + leaving]!; sums[i + 1]! += green - from[at + leaving + 1]!; sums[i + 2]! += blue - from[at + leaving + 2]!;
      if (channels === 4) { const solid = from[at + below + 3]!; to[at + 3] = (sums[i + 3]! + part * (from[at + above + 3]! + solid)) * by + 0.5; sums[i + 3]! += solid - from[at + leaving + 3]!; }
    }
  }
}

/** A picture softened by a radius of two pixels or more is read as well off a copy of half that many pixels to one, where it is softened in a part of the time. */
const SMALLER = 2;
/** Each pixel of the small one is the mean of the square of `by` pixels that it covers. */
function meanOfSquares(from: Uint8Array | Uint8ClampedArray, width: number, height: number, by: number, channels: number): Uint8Array {
  const wide = Math.ceil(width / by), high = Math.ceil(height / by), out = new Uint8Array(wide * high * 4), sums = new Int32Array(wide * 4);
  for (let y = 0, at = 0; y < height; y += 1) {
    for (let cell = 0, x = 0; cell < wide; cell += 1) for (const end = Math.min(width, x + by); x < end; x += 1, at += 4) { sums[cell * 4]! += from[at]!; sums[cell * 4 + 1]! += from[at + 1]!; sums[cell * 4 + 2]! += from[at + 2]!; if (channels === 4) sums[cell * 4 + 3]! += from[at + 3]!; }
    if ((y + 1) % by && y < height - 1) continue;
    const row = Math.floor(y / by), rows = y + 1 - row * by;
    for (let cell = 0, to = row * wide * 4; cell < wide; cell += 1, to += 4) { const many = rows * (Math.min(width, (cell + 1) * by) - cell * by); for (let c = 0; c < 4; c += 1) { out[to + c] = sums[cell * 4 + c]! / many + 0.5; sums[cell * 4 + c] = 0; } }
  }
  return out;
}

const SPLIT = 'splitDetail(picture, by)';
/** The large shapes and the fine grain of a picture apart, as {coarse, fine}: `coarse` is the picture softened by a radius of `by` pixels (2 for pores and threads, 8 for creases), `fine` what that took away, gray where nothing went; `joinDetail` puts them together again, to the byte. */
function splitDetail(picture: Picture, by: number, how?: undefined): { coarse: Picture; fine: Picture } {
  readHow(how, [], SPLIT);
  const of = pictureIn(picture, SPLIT), { data, height, width } = of, coarse = new Uint8ClampedArray(data.length), fine = new Uint8ClampedArray(data.length);
  inRange(by, 0.5, 500, `${SPLIT}: by`, 'It is the radius in pixels below which a thing counts as fine grain.');
  let isSolid = true, given: Uint8Array | Uint8ClampedArray = data;
  for (let at = 3; at < data.length && isSolid; at += 4) isSolid = data[at] === 255;
  // What is clear has no color to give to the pixels beside it.
  if (!isSolid) { given = new Uint8Array(data.length); for (let at = 0; at < data.length; at += 4) { const solid = data[at + 3]!; given[at] = data[at]! * solid / 255 + 0.5; given[at + 1] = data[at + 1]! * solid / 255 + 0.5; given[at + 2] = data[at + 2]! * solid / 255 + 0.5; given[at + 3] = solid; } }
  const channels = isSolid ? 3 : 4, less = Math.max(1, Math.floor(by / SMALLER)), wide = Math.ceil(width / less), high = Math.ceil(height / less), small = less === 1 ? given : meanOfSquares(given, width, height, less, channels), other = new Uint8Array(small.length), soft = new Uint8Array(small.length);
  softAcross(small, other, wide, high, by / less, channels); softDown(other, soft, wide, high, by / less, channels);
  softAcross(soft, other, wide, high, by / less, channels); softDown(other, soft, wide, high, by / less, channels);
  // Half of an odd step would be lost: the coarse one goes that one step toward the picture, and what is left is even.
  const part = (at: number, even: number, solid: number): void => { const own = data[at]!, half = ((own - (solid >= 255 ? even : solid > 0 ? Math.min(255, even * 255 / solid) : own)) / 2) | 0; coarse[at] = own - 2 * half; fine[at] = half + 128; };
  const lefts = Int32Array.from({ length: width }, (_, x) => Math.min(wide - 1, Math.max(0, (x + 0.5) / less - 0.5) | 0) * 4), rights = Int32Array.from(lefts, (left) => Math.min(wide * 4 - 4, left + 4)), shares = Float32Array.from({ length: width }, (_, x) => Math.max(0, (x + 0.5) / less - 0.5) - lefts[x]! / 4), line = new Float32Array(wide * 4);
  for (let y = 0, at = 0; y < height; y += 1) {
    const down = Math.max(0, (y + 0.5) / less - 0.5), above = Math.min(high - 1, down | 0) * wide * 4, below = Math.min((high - 1) * wide * 4, above + wide * 4), share = down - above / (wide * 4);
    if (less > 1) for (let n = 0; n < line.length; n += 1) line[n] = soft[above + n]! + (soft[below + n]! - soft[above + n]!) * share;
    for (let x = 0; x < width; x += 1, at += 4) {
      if (less === 1) { const solid = isSolid ? 255 : data[at + 3] ? soft[at + 3]! : 0; part(at, soft[at]!, solid); part(at + 1, soft[at + 1]!, solid); part(at + 2, soft[at + 2]!, solid); }
      else {
        const left = lefts[x]!, right = rights[x]!, across = shares[x]!, solid = isSolid ? 255 : data[at + 3] ? line[left + 3]! + (line[right + 3]! - line[left + 3]!) * across : 0;
        for (let c = 0; c < 3; c += 1) part(at + c, line[left + c]! + (line[right + c]! - line[left + c]!) * across, solid);
      }
      coarse[at + 3] = data[at + 3]!; fine[at + 3] = data[at + 3]!;
    }
  }
  return { coarse: { ...of, data: coarse }, fine: { ...of, data: fine } };
}

/** The picture that a `coarse` and a `fine` one of `splitDetail` make together, also after one of them was changed, given as two pictures or as the {coarse, fine} that `splitDetail` gave: the coarse one with twice what the fine one lies above or below its gray. */
function joinDetail(coarse: Picture | { readonly coarse: Picture; readonly fine: Picture }, fine?: Picture, how?: undefined): Picture {
  readHow(how, [], 'joinDetail(coarse, fine)');
  const call = 'joinDetail(coarse, fine)', both = fine === undefined && typeof coarse === 'object' && coarse !== null && 'coarse' in coarse ? coarse : null, of = pictureIn(both ? both.coarse : coarse, call), grain = pictureIn(both ? both.fine : fine, call), out = of.data.slice();
  if (of.width !== grain.width || of.height !== grain.height) throw new Error(`${call}: the coarse picture is ${sizeText(of)} and the fine one ${sizeText(grain)}. They must be of one size, as splitDetail gave them: bring both to it first.`);
  for (let at = 0; at < out.length; at += 4) for (let c = 0; c < 3; c += 1) out[at + c] = of.data[at + c]! + 2 * (grain.data[at + c]! - 128);
  return { ...of, data: out };
}

export const SHADING = { shadingOf, flatColor, relit, splitDetail, joinDetail } as const;
export const SHADING_ALSO = {
  shading: 'shadingOf', lightMap: 'shadingOf', illumination: 'shadingOf', albedo: 'flatColor', flattenShading: 'flatColor', evenLighting: 'flatColor', relight: 'relit', applyShading: 'relit', frequencySplit: 'splitDetail', highPass: 'splitDetail',
} as const satisfies Readonly<Record<string, keyof typeof SHADING>>;
