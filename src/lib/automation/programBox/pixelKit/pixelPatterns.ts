/** Patterns to lay behind things or over them: bands, dots, a board of squares, a sheet of paper, clouds, and a tile hung as wallpaper. Each gives something new of the size that is asked for. */
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { blankPicture, checkedPicture, inRange, resize, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { mulberry32 } from '@/lib/pixelOps/lowPoly';

type Rgba = readonly [red: number, green: number, blue: number, cover: number];

const within = (value: number, least: number, most: number): number => (value < least ? least : value > most ? most : value);
const shown = (value: unknown): string => (typeof value === 'string' ? `'${value.slice(0, 40)}'` : typeof value === 'function' ? 'a function' : Array.isArray(value) ? `[${value.slice(0, 5).map(shown).join(', ')}]` : typeof value === 'object' && value !== null ? 'an object' : String(value));

/** The options of a call that is written as `name(width, height, {one, two})`: one that it does not have is refused by name. */
function optionsIn<T extends object>(given: T | null | undefined, form: string): T {
  if (given === undefined || given === null) return {} as T;
  if (typeof given !== 'object' || Array.isArray(given) || ArrayBuffer.isView(given)) throw new Error(`${form} takes its options in braces, not ${shown(given)}.`);
  const known = /\{(.*)\}/u.exec(form)![1]!.split(', '), odd = Object.keys(given).find((name) => !known.includes(name));
  if (odd !== undefined) throw new Error(`${form} knows no ${odd}: take one of these or leave it out.`);
  return given;
}

function anyColor(color: unknown, name: string): Rgba {
  if (color === 'transparent') return [0, 0, 0, 0];
  if (typeof color === 'string') {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(color.trim())?.[1];
    if (hex) { const value = Number.parseInt(hex.length === 3 ? [...hex].map((one) => one + one).join('') : hex, 16); return [value >>> 16, value >>> 8 & 255, value & 255, 255]; }
  } else if (Array.isArray(color) && (color.length === 3 || color.length === 4) && color.every((one) => typeof one === 'number' && one >= 0 && one <= 255)) {
    const [r, g, b, a = 255] = (color as number[]).map(Math.round);
    return [r!, g!, b!, a];
  }
  throw new Error(`${shown(color)} is not a color here: write ${name} as '#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] in bytes, or 'transparent'.`);
}
function colorsIn(colors: unknown, form: string): Rgba[] {
  if (!Array.isArray(colors) || colors.length < 2 || colors.length > 64) throw new Error(`${form} needs a list of 2 to 64 colors, like ['#1d3557', '#f1faee'], not ${shown(colors)}.`);
  return colors.map((one) => anyColor(one, 'each of colors'));
}
/** One pixel as the four bytes lie in memory. */
const packed = ([r, g, b, cover]: Rgba): number => (cover << 24 | b << 16 | g << 8 | r) >>> 0;
/** The color that is `share` of the way from one to another, a clear one giving no color. */
function mixed(one: Rgba, other: Rgba, share: number): number {
  const first = one[3] * (1 - share), second = other[3] * share, all = first + second;
  return all ? packed([Math.round((one[0] * first + other[0] * second) / all), Math.round((one[1] * first + other[1] * second) / all), Math.round((one[2] * first + other[2] * second) / all), Math.round(all)]) : 0;
}
/** Lays a color over what a pixel holds already; `cover` from 0 to 1. */
function layOver(data: Uint8ClampedArray, at: number, [r, g, b, solid]: Rgba, cover: number): void {
  const over = solid / 255 * cover, under = data[at + 3]! / 255 * (1 - over), all = over + under;
  if (!all) return;
  data[at] = (r * over + data[at]! * under) / all; data[at + 1] = (g * over + data[at + 1]! * under) / all; data[at + 2] = (b * over + data[at + 2]! * under) / all; data[at + 3] = all * 255;
}
/** Where an angle points: turned clockwise from pointing right, as `turn` turns a picture. */
function wayOf(degrees: number): readonly [across: number, down: number] {
  const turned = degrees * Math.PI / 180, even = (value: number): number => (Math.abs(value - Math.round(value)) < 1e-9 ? Math.round(value) : value);
  return [even(Math.cos(turned)), even(Math.sin(turned))];
}
/** What was written into the first `some` of `all` equal parts, in all of them: each time twice as much is there. */
function fillOn(data: Uint8ClampedArray, start: number, some: number, all: number): void {
  for (let there = some; there < all; there *= 2) data.copyWithin(start + there, start, start + Math.min(there, all - there));
}

interface Banded { readonly colors?: readonly unknown[]; readonly size?: number; readonly angle?: number }
/** A picture of `width` by `height` pixels in bands of `colors`, a list of two or more, each band `size` pixels wide; `angle` turns them clockwise in degrees, 0 lying level and 90 standing upright, and the first band is at the upper left. */
function stripes(width: number, height: number, colors: readonly unknown[] | Banded, how?: Omit<Banded, 'colors'>): Picture {
  const { angle = 0, colors: list, size }: Banded = Array.isArray(colors) ? { ...optionsIn(how, 'stripes(width, height, colors, {size, angle})'), colors: colors as readonly unknown[] } : optionsIn(colors as Banded, 'stripes(width, height, {colors, size, angle})');
  const out = blankPicture(width, height), inks = colorsIn(list, 'stripes(width, height, colors)'), flat = inks.map(packed), pixels = new Uint32Array(out.data.buffer);
  const wide = inRange(size ?? Math.max(1, Math.round(Math.min(out.width, out.height) / inks.length / 4)), 1, 30_000, 'stripes(width, height, colors, {size})', 'It is how wide one band is, in pixels.');
  inRange(angle, -360, 360, 'stripes(width, height, colors, {angle})', 'It turns the bands clockwise, in degrees: 0 lies level, 90 stands upright.');
  // Across the bands, towards the lower right: so the first color is the one at the upper left.
  const [along, fall] = wayOf(angle), isOther = along < fall || (along === fall && along < 0), across = isOther ? fall : -fall, down = isOther ? -along : along, own = (band: number): number => ((band % inks.length) + inks.length) % inks.length;
  const bandAt = (lies: number): number => {
    const at = lies / wide, band = Math.floor(at), into = (at - band) * wide, beside = into < 0.5 ? band - 1 : wide - into < 0.5 ? band + 1 : band;
    return beside === band ? flat[own(band)]! : mixed(inks[own(band)]!, inks[own(beside)]!, 0.5 - Math.min(into, wide - into));
  };
  if (across === 0) for (let y = 0; y < out.height; y += 1) pixels.fill(bandAt((y + 0.5) * down), y * out.width, (y + 1) * out.width);
  else for (let y = 0, p = 0; y < (down === 0 ? 1 : out.height); y += 1) for (let x = 0; x < out.width; x += 1, p += 1) pixels[p] = bandAt((x + 0.5) * across + (y + 0.5) * down);
  if (down === 0) fillOn(out.data, 0, out.width * 4, out.data.length);
  return out;
}

/** Rows of dots that are set off lie so much closer than the dots of one row, so that each dot is as far from all six around it. */
const ROWS_CLOSER = Math.sqrt(3) / 2;
interface Dotted { readonly color?: unknown; readonly ground?: unknown; readonly size?: number; readonly gap?: number; readonly offset?: boolean }
/** A picture of `width` by `height` pixels with a field of round dots in `color` on `ground`: each dot `size` pixels wide and `gap` pixels from the next, and with `offset` every second row set off by half a step. */
function dots(width: number, height: number, how?: Dotted): Picture {
  const form = 'dots(width, height, {color, ground, size, gap, offset})', { color = '#222222', gap, ground = '#ffffff', offset = true, size } = optionsIn(how, form), out = blankPicture(width, height), ink = anyColor(color, 'color'), under = anyColor(ground, 'ground');
  const wide = inRange(size ?? Math.max(2, Math.round(Math.min(out.width, out.height) / 12)), 1, 10_000, 'dots(width, height, {size})', 'It is how wide one dot is, in pixels.'), apart = inRange(gap ?? wide, 0, 10_000, 'dots(width, height, {gap})', 'It is the room between two dots, in pixels.');
  if (typeof offset !== 'boolean') throw new Error(`dots(width, height, {offset}) is true, with every second row set off by half a step, or false, not ${shown(offset)}.`);
  const step = wide + apart, rows = offset ? step * ROWS_CLOSER : step, reach = wide / 2, flat = packed(ink), pixels = new Uint32Array(out.data.buffer);
  if (under[3]) pixels.fill(packed(under));
  for (let row = 0, cy = step / 2; cy - reach - 1 < out.height; row += 1, cy += rows) for (let cx = offset && row % 2 ? 0 : step / 2; cx - reach - 1 < out.width; cx += step) {
    for (let y = Math.max(0, Math.floor(cy - reach - 0.5)); y < Math.min(out.height, cy + reach + 1); y += 1) for (let x = Math.max(0, Math.floor(cx - reach - 0.5)); x < Math.min(out.width, cx + reach + 1); x += 1) {
      const cover = reach + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (cover >= 1 && ink[3] === 255) pixels[y * out.width + x] = flat; else if (cover > 0) layOver(out.data, (y * out.width + x) * 4, ink, Math.min(1, cover));
    }
  }
  return out;
}

/** The squares of a board by itself: white and light gray, as clear ground is shown. */
const BOARD: readonly unknown[] = ['#ffffff', '#cccccc'];
interface Squared { readonly colors?: readonly unknown[]; readonly size?: number }
/** A picture of `width` by `height` pixels as a board of squares in `colors`, a list of two or more that take turns, each square `size` pixels wide. */
function checker(width: number, height: number, colors: readonly unknown[] | Squared = BOARD, size?: number | Omit<Squared, 'colors'>): Picture {
  const { colors: list = BOARD, size: given }: Squared = !Array.isArray(colors) ? optionsIn(colors as Squared, 'checker(width, height, {colors, size})') : { ...(typeof size === 'object' && size !== null ? optionsIn(size, 'checker(width, height, colors, {size})') : { size }), colors: colors as readonly unknown[] };
  const out = blankPicture(width, height), flat = colorsIn(list, 'checker(width, height, colors, size)').map(packed), pixels = new Uint32Array(out.data.buffer);
  const wide = inRange(given ?? Math.max(1, Math.round(Math.min(out.width, out.height) / 8)), 1, 30_000, 'checker(width, height, colors, size)', 'It is how wide one square is, in pixels.');
  const kinds = flat.map((_, kind) => Uint32Array.from({ length: out.width }, (__, x) => flat[(Math.floor(x / wide) + kind) % flat.length]!));
  for (let y = 0; y < out.height; y += 1) pixels.set(kinds[Math.floor(y / wide) % flat.length]!, y * out.width);
  return out;
}

/** A number from 0 to 1 that is always the same for a place and a seed. */
function numberAt(x: number, y: number, seed: number): number {
  let mix = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca6b) ^ Math.imul(seed, 0xc2b2ae35);
  mix = Math.imul(mix ^ mix >>> 15, 0x2c1b3c6d); mix = Math.imul(mix ^ mix >>> 12, 0x297a2d39);
  return ((mix ^ mix >>> 15) >>> 0) / 4_294_967_296;
}
/** How much each of four numbers in a row counts for a place between the second and the third, so that what they give together is a curve without a corner anywhere. */
const smoothShares = (part: number): readonly [number, number, number, number] => [(1 - part) ** 3 / 6, (3 * part ** 3 - 6 * part ** 2 + 4) / 6, (-3 * part ** 3 + 3 * part ** 2 + 3 * part + 1) / 6, part ** 3 / 6];
/** Soft clouds, row by row and from 0 to 1: random numbers on a net of squares `size` pixels wide, and on finer nets that count half as much each. The net begins at the upper left, so a larger field goes on where a smaller one ends. */
function cloudRows(width: number, size: number, seed: number, nets: number): (y: number, into: Float32Array) => void {
  const layers: { readonly cell: number; readonly counts: number; readonly at: Int32Array; readonly shares: Float32Array; readonly held: Float32Array; readonly salt: number }[] = [];
  for (let n = 0, cell = size, counts = 1; n < nets && (n === 0 || cell >= 2); n += 1, cell /= 2, counts /= 2) {
    const at = new Int32Array(width), shares = new Float32Array(width * 4);
    for (let x = 0; x < width; x += 1) { const lies = (x + 0.5) / cell, low = Math.floor(lies); at[x] = low; shares.set(smoothShares(lies - low), x * 4); }
    layers.push({ cell, counts, at, shares, held: new Float32Array(Math.ceil(width / cell) + 4), salt: Math.imul(seed, 131) + n });
  }
  const all = layers.reduce((sum, { counts }) => sum + counts, 0);
  return (y, into) => {
    into.fill(0);
    for (const { at, cell, counts, held, salt, shares } of layers) {
      const lies = (y + 0.5) / cell, low = Math.floor(lies), [one, two, three, four] = smoothShares(lies - low);
      for (let c = 0; c < held.length; c += 1) held[c] = (numberAt(c - 1, low - 1, salt) * one + numberAt(c - 1, low, salt) * two + numberAt(c - 1, low + 1, salt) * three + numberAt(c - 1, low + 2, salt) * four) * counts / all;
      for (let x = 0, w = 0; x < width; x += 1, w += 4) { const c = at[x]!; into[x]! += held[c]! * shares[w]! + held[c + 1]! * shares[w + 1]! + held[c + 2]! * shares[w + 2]! + held[c + 3]! * shares[w + 3]!; }
    }
  };
}

/** At full grain a sheet is lighter and darker by so many steps of 255 from pixel to pixel, in its tooth and in its clouds; these two are so wide in shares of the longer side. A sheet as wide as high has so many fibres, each so long in shares of the longer side, at most so many steps lighter or darker, and one pixel thick for each so many pixels of the longer side. */
const SPECKS = 7, TOOTH = 6, TOOTH_SIZE = 1 / 250, CLOUDS = 8, CLOUD_SIZE = 1 / 30, FIBRES = 115, FIBRE_LONG = [0.012, 0.045] as const, FIBRE_STEPS = 16, FIBRE_THICK = 1500;
interface Sheet { readonly color?: unknown; readonly grain?: number; readonly seed?: number }
/** A sheet of paper of `width` by `height` pixels in `color`, with fine specks, soft clouds and fibres as strong as `grain` from 0 to 1 says; the same `seed` gives the same sheet. */
function paper(width: number, height: number, how?: Sheet): Picture {
  const form = 'paper(width, height, {color, grain, seed})', { color = '#f4ecd8', grain = 0.3, seed = 1 } = optionsIn(how, form), out = blankPicture(width, height), { data } = out, [r, g, b, cover] = anyColor(color, 'color'), long = Math.max(out.width, out.height);
  inRange(grain, 0, 1, 'paper(width, height, {grain})', '0 is a flat sheet, 0.3 a fine paper, 1 a rough one.');
  inRange(seed, 0, 4_294_967_295, 'paper(width, height, {seed})', 'It is a whole number: another one gives another sheet.');
  new Uint32Array(data.buffer).fill(packed([r, g, b, cover]));
  if (grain === 0 || cover === 0) return out;
  const toothAt = cloudRows(out.width, Math.max(3, long * TOOTH_SIZE), seed + 1, 2), cloudsAt = cloudRows(out.width, Math.max(8, long * CLOUD_SIZE), seed, 2), tooth = new Float32Array(out.width), clouds = new Float32Array(out.width), next = mulberry32(seed);
  let state = (Math.imul(seed + 1, 0x9e3779b1) | 0) || 1;
  for (let y = 0, at = 0; y < out.height; y += 1) {
    toothAt(y, tooth); cloudsAt(y, clouds);
    for (let x = 0; x < out.width; x += 1, at += 4) {
      // Two draws added up fall near the middle more often than far from it, as the specks of paper do.
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
      const more = ((((state & 0xffff) + (state >>> 16)) / 65_535 - 1) * SPECKS + (tooth[x]! * 2 - 1) * TOOTH + (clouds[x]! * 2 - 1) * CLOUDS) * grain;
      data[at] = r + more; data[at + 1] = g + more; data[at + 2] = b + more;
    }
  }
  const thick = Math.max(1, Math.round(long / FIBRE_THICK));
  for (let left = Math.round(FIBRES * out.width * out.height / long / long); left > 0; left -= 1) {
    const turned = next() * Math.PI, across = Math.cos(turned), down = Math.sin(turned), steps = Math.max(2, Math.round(long * (FIBRE_LONG[0] + (FIBRE_LONG[1] - FIBRE_LONG[0]) * next()))), more = (next() < 0.6 ? 1 : -1) * (0.3 + 0.7 * next()) * FIBRE_STEPS * grain, fromX = next() * out.width, fromY = next() * out.height;
    for (let side = 0; side < thick; side += 1) for (let n = 0, x = fromX - down * side, y = fromY + across * side; n < steps; n += 1, x += across, y += down) {
      const x0 = Math.floor(x), y0 = Math.floor(y);
      for (let j = 0; j < 2; j += 1) for (let i = 0; i < 2; i += 1) {
        const px = x0 + i, py = y0 + j, by = more * (i ? x - x0 : 1 - x + x0) * (j ? y - y0 : 1 - y + y0), at = (py * out.width + px) * 4;
        if (px >= 0 && py >= 0 && px < out.width && py < out.height) { data[at] = data[at]! + by; data[at + 1] = data[at + 1]! + by; data[at + 2] = data[at + 2]! + by; }
      }
    }
  }
  return out;
}

/** Clouds have so many nets, and what they come to is spread around the middle by so much, so that a mask of them has its dark and its light. */
const NETS = 5, SPREAD = 2.6;
interface Clouded { readonly size?: number; readonly seed?: number }
/** A mask of `width` by `height` pixels of soft clouds, from 0 to 255, for a rule or a mask of one's own: `size` is how wide the largest clouds are in pixels, and the same `seed` gives the same clouds. */
function noiseField(width: number, height: number, how?: Clouded): Mask {
  const form = 'noiseField(width, height, {size, seed})', { seed = 1, size } = optionsIn(how, form), photo = blankPicture(width, height), wide = inRange(size ?? Math.max(2, Math.max(photo.width, photo.height) / 4), 2, 30_000, 'noiseField(width, height, {size})', 'It is how wide the largest clouds are, in pixels.');
  inRange(seed, 0, 4_294_967_295, 'noiseField(width, height, {seed})', 'It is a whole number: another one gives other clouds.');
  const rowAt = cloudRows(photo.width, wide, seed, NETS), row = new Float32Array(photo.width), data = new Uint8Array(photo.width * photo.height);
  for (let y = 0, p = 0; y < photo.height; y += 1) { rowAt(y, row); for (let x = 0; x < photo.width; x += 1, p += 1) data[p] = Math.round(within((row[x]! - 0.5) * SPREAD + 0.5, 0, 1) * 255); }
  return new Mask(photo, data);
}

/** Writes the pixel that lies `share` of the way from one to another, a clear one giving no color. */
function writeBetween(from: Uint8ClampedArray, one: number, other: number, share: number, to: Uint8ClampedArray, at: number): void {
  const first = from[one + 3]! * (1 - share), second = from[other + 3]! * share, all = first + second;
  if (!all) { to[at + 3] = 0; return; }
  to[at] = (from[one]! * first + from[other]! * second) / all; to[at + 1] = (from[one + 1]! * first + from[other + 1]! * second) / all; to[at + 2] = (from[one + 2]! * first + from[other + 2]! * second) / all; to[at + 3] = all;
}

interface Seamed { readonly overlap?: number }
/** The picture made to repeat without a seam: a strip at its right and one at its bottom, `overlap` of its width and of its height from 0 to 0.5, are faded into its left and its top, and it is smaller by those strips. */
function seamless(picture: Picture, how?: Seamed): Picture {
  const form = 'seamless(picture, {overlap})', { overlap = 0.15 } = optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture);
  if (!width || !height) throw new Error(`${form}: this picture is empty, 0 pixels, so there is nothing to work on. Look at the step that made it.`);
  inRange(overlap, 0, 0.5, 'seamless(picture, {overlap})', 'It is the share of the width and of the height that is faded over.');
  const lapX = Math.min(width - 1, Math.round(width * overlap)), lapY = Math.min(height - 1, Math.round(height * overlap)), wide = width - lapX, high = height - lapY, rows = new Uint8ClampedArray(wide * height * 4), out = new Uint8ClampedArray(wide * high * 4);
  for (let y = 0; y < height; y += 1) {
    rows.set(data.subarray(y * width * 4, (y * width + wide) * 4), y * wide * 4);
    for (let x = 0; x < lapX; x += 1) writeBetween(data, (y * width + x + wide) * 4, (y * width + x) * 4, (x + 0.5) / lapX, rows, (y * wide + x) * 4);
  }
  out.set(rows.subarray(0, out.length));
  for (let y = 0; y < lapY; y += 1) for (let x = 0; x < wide; x += 1) writeBetween(rows, ((y + high) * wide + x) * 4, (y * wide + x) * 4, (y + 0.5) / lapY, out, (y * wide + x) * 4);
  return { width: wide, height: high, left, top, data: out };
}

interface Hung { readonly width?: number; readonly height?: number; readonly scale?: number; readonly drop?: number; readonly turn?: number }
/** A picture of `width` by `height` pixels filled with the picture as a tile, as wallpaper is hung: `scale` makes the tile larger or smaller, `drop` from 0 to 1 hangs every second column lower by that share of a tile, and `turn` turns the whole pattern clockwise in degrees about its upper left corner. */
function repeat(picture: Picture, width: number | Hung, height?: number, how?: Omit<Hung, 'width' | 'height'>): Picture {
  const all: Hung = typeof width === 'object' && width !== null ? optionsIn(width, 'repeat(picture, {width, height, scale, drop, turn})') : { ...optionsIn(how, 'repeat(picture, width, height, {scale, drop, turn})'), width, height };
  const { drop = 0, scale = 1, turn = 0 } = all, given = checkedPicture(picture);
  if (!given.width || !given.height) throw new Error('repeat(picture, width, height): this picture is empty, 0 pixels, so there is nothing to fill with. Look at the step that made it.');
  const out = blankPicture(all.width as number, all.height as number), to = out.data;
  inRange(scale, 0.01, 100, 'repeat(picture, width, height, {scale})', '1 is the tile as it is, 0.5 half as large.');
  inRange(drop, 0, 1, 'repeat(picture, width, height, {drop})', '0.5 hangs every second column half a tile lower.');
  inRange(turn, -360, 360, 'repeat(picture, width, height, {turn})', 'It is in degrees clockwise.');
  if (Math.max(given.width, given.height) * scale > 30_000) throw new Error(`repeat(picture, width, height, {scale}) would make a tile of ${Math.round(given.width * scale).toString()} by ${Math.round(given.height * scale).toString()} pixels: take a smaller scale.`);
  const tile = scale === 1 ? given : resize(given, { width: Math.max(1, Math.round(given.width * scale)), height: Math.max(1, Math.round(given.height * scale)), fit: 'stretch' }), { data } = tile, wide = tile.width, high = tile.height, lower = Math.round(drop * high) % high;
  const [across, down] = wayOf(turn), line = out.width * 4;
  if (across === 1) {
    // One tile and its lower neighbor, then twice as much again and again: across the first rows and down the picture.
    for (let y = 0; y < Math.min(high, out.height); y += 1) {
      for (let x = 0; x < Math.min(wide * 2, out.width); x += 1) { const from = ((x < wide ? y : (y - lower + high) % high) * wide + x % wide) * 4; for (let c = 0; c < 4; c += 1) to[y * line + x * 4 + c] = data[from + c]!; }
      fillOn(to, y * line, Math.min(wide * 2, out.width) * 4, line);
    }
    fillOn(to, 0, Math.min(high, out.height) * line, to.length);
    return out;
  }
  // Both kinds of column side by side, with one more pixel at the right and below, so that a place between pixels needs no way round.
  const both = wide * 2, edge = both + 1, pair = new Uint8ClampedArray(edge * (high + 1) * 4);
  for (let y = 0; y <= high; y += 1) for (let x = 0; x <= both; x += 1) { const from = (((x % both < wide ? y : y - lower + high) % high) * wide + x % wide) * 4; for (let c = 0; c < 4; c += 1) pair[(y * edge + x) * 4 + c] = data[from + c]!; }
  for (let y = 0, at = 0; y < out.height; y += 1) for (let x = 0, u = (x + 0.5) * across + (y + 0.5) * down - 0.5, v = (y + 0.5) * across - (x + 0.5) * down - 0.5; x < out.width; x += 1, at += 4, u += across, v -= down) {
    const x0 = Math.floor(u + 1e-9), y0 = Math.floor(v + 1e-9), tx = Math.max(0, u - x0), ty = Math.max(0, v - y0), p = ((((y0 % high) + high) % high) * edge + ((x0 % both) + both) % both) * 4;
    let r = 0, g = 0, b = 0, a = 0;
    for (let n = 0; n < 4; n += 1) { const q = p + ((n & 1) + (n >> 1) * edge) * 4, cover = pair[q + 3]! * (n & 1 ? tx : 1 - tx) * (n >> 1 ? ty : 1 - ty); r += pair[q]! * cover; g += pair[q + 1]! * cover; b += pair[q + 2]! * cover; a += cover; }
    if (a > 0) { to[at] = r / a; to[at + 1] = g / a; to[at + 2] = b / a; to[at + 3] = a; }
  }
  return out;
}

export const PATTERNS = { stripes, dots, checker, paper, noiseField, seamless, repeat } as const;
export const PATTERNS_ALSO = {
  polkaDots: 'dots', checkerboard: 'checker', grid: 'checker', paperTexture: 'paper', clouds: 'noiseField', perlin: 'noiseField', makeTileable: 'seamless', wallpaper: 'repeat', patternFill: 'repeat',
} as const satisfies Readonly<Record<string, keyof typeof PATTERNS>>;
