/** Pictures as the kit hands them round: straight RGBA bytes that know where on the canvas they lie. */
import { dimensionText } from '@/lib/shell/copyFormat';
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/programBox/programBox';

import { asPicture, isSide } from './grids';
import { resample, type Rgba } from './resample';
import { nearestBackgroundColourLabel } from '@/lib/selection/subjectBackgroundColours';

export interface Picture { readonly width: number; readonly height: number; readonly left: number; readonly top: number; readonly data: Uint8ClampedArray<ArrayBuffer> }
export interface Box { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
export type Rgb = readonly [number, number, number];

const wholeNumber = (value: number, name: string): number => {
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number, not ${String(value)}.`);
  return Math.round(value);
};

/** Every number of the kit goes through here: a wrong one is refused with its range, never bent into it. */
export function inRange(value: unknown, least: number, most: number, name: string, hint = ''): number {
  if (typeof value !== 'number' || !(value >= least && value <= most)) throw new Error(`${name} goes from ${least.toString()} to ${most.toString()}, not ${String(value)}.${hint ? ` ${hint}` : ''}`);
  return value;
}
/** What was handed over instead of a picture, and how to come to one. */
function whatItIs(value: unknown): string {
  if (value instanceof Promise) return 'a promise: put `await` before it';
  if (Array.isArray(value)) return value.length === 4 && value.every((one) => typeof one === 'number') ? 'a place: cut(photo, {left, top, right, bottom}) gives the picture in it' : 'a list: take one of it, like list[0]';
  if (typeof value !== 'object' || value === null) return typeof value === 'string' ? `the text “${value.slice(0, 60)}”: read a file with await readPicture(name)` : String(value);
  const { data, height, picture, width, ...rest } = value as Record<string, unknown>;
  if ((value as { toEdge?: unknown }).toEdge instanceof Function) return 'a mask: mask.cut(\'the jar\') makes a thing of it';
  if ((value as { ground?: unknown }).ground instanceof Function) return 'a line, which is a picture once it is waited for: put `await` before it, like (await photo.light(0.4))';
  if (picture instanceof Function) return 'a layer: use layer.picture() or layer.draw()';
  if (picture) return 'a thing: its picture is thing.picture';
  if (Array.isArray((value as { names?: unknown }).names)) return 'what layers(…) saved: open(it) is a line that begins with its finished picture, and await readPicture(it.names[1]) reads it';
  if (data !== undefined) return `made by hand, and does not fit: data must be a Uint8ClampedArray of width × height × 4 (${dimensionText(String(width), String(height), '')} × 4). fill(width, height, color) gives one to write into`;
  return 'left' in rest && 'right' in rest ? 'a box: cut(picture, box) gives the picture in it' : 'something else';
}
export function checkedPicture(picture: Picture): Picture {
  const isWhole = isSide(picture?.width) && isSide(picture?.height);
  if (isWhole && picture.data instanceof Uint8ClampedArray && picture.data.length === picture.width * picture.height * 4 && Number.isFinite(picture.left) && Number.isFinite(picture.top)) return picture;
  const own = asPicture(picture);
  if (own) return own;
  if (!isWhole || !(picture.data instanceof Uint8ClampedArray) || picture.data.length !== picture.width * picture.height * 4) throw new Error(`This is no picture, but ${whatItIs(picture)}. Pictures come from await readPicture, fill, words, cut, resize, turn, change, layer.picture() and draw().`);
  return picture;
}

/** A program makes no larger picture than it may hand out. */
export function withinMost(width: number, height: number): void {
  if (width * height > PROGRAM_BOX_LIMITS.pixels) throw new Error(`A picture of ${width.toString()} by ${height.toString()} would have ${Math.ceil(width * height / 1e6).toString()} million pixels, and a program makes ${(PROGRAM_BOX_LIMITS.pixels / 1e6).toString()} million at most. Make it smaller.`);
}
export function blankPicture(width: number, height: number, left = 0, top = 0): Picture {
  const w = wholeNumber(width, 'width'), h = wholeNumber(height, 'height');
  if (w < 1 || h < 1 || w > 30_000 || h > 30_000) throw new Error(`A picture of ${w.toString()} by ${h.toString()} pixels is not possible: use 1 to 30000.`);
  withinMost(w, h);
  return { width: w, height: h, left: wholeNumber(left, 'left'), top: wholeNumber(top, 'top'), data: new Uint8ClampedArray(w * h * 4) };
}

export function readColor(color: string): Rgb {
  const hex = /^#([0-9a-f]{6})$/iu.exec(color)?.[1];
  if (!hex) throw new Error(`"${color}" is not a color here: write it as '#rrggbb'.`);
  const value = Number.parseInt(hex, 16);
  return [value >>> 16, value >>> 8 & 255, value & 255];
}
export const colorText = (rgb: readonly number[]): string => `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
const BYTE = 255;
/** Three numbers as the color they are; all else as it is. */
export const inHex = (value: unknown): unknown => (Array.isArray(value) && value.length === 3 && value.every((one) => typeof one === 'number' && one >= 0 && one <= BYTE) ? colorText(value as number[]) : value);

/** The color in a word, as a person would say it: 'dark blue'. */
export const colorName = ([r, g, b]: readonly number[]): string => nearestBackgroundColourLabel(r!, g!, b!, false).toLowerCase();

/** A picture of one color, or a clear one to paint on. */
/** The pixels of clear pictures that were made to be painted on. An empty layer of a file is none: a change of color leaves it empty. */
const toPaint = new WeakSet<Uint8ClampedArray>();
export function fill(width: number, height: number, color: string): Picture {
  const picture = blankPicture(width, height);
  if (color === 'transparent') { toPaint.add(picture.data); return picture; }
  const [r, g, b] = readColor(color);
  new Uint32Array(picture.data.buffer).fill((255 << 24 | b << 16 | g << 8 | r) >>> 0);
  return picture;
}

export function inkBox({ data, height, left, top, width }: Picture): Box | null {
  let first = width, last = -1, high = -1, low = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4 + 3;
    let x = 0;
    while (x < width && data[row + x * 4] === 0) x += 1;
    if (x === width) continue;
    if (high < 0) high = y;
    low = y;
    if (x < first) first = x;
    for (x = width - 1; x > last && data[row + x * 4] === 0; x -= 1);
    if (x > last) last = x;
  }
  return high < 0 ? null : { left: left + first, top: top + high, right: left + last + 1, bottom: top + low + 1 };
}

/** The part inside `box`, in places of the canvas; without a box, everything clear at the edges goes. `round`: a circle inside the box, or around all of it. */
export function cut(picture: Picture, box: Box | null = inkBox(checkedPicture(picture)), { round }: { round?: 'inside' | 'around' } = {}): Picture {
  if (round !== undefined) return cutRound(picture, box, round);
  if (!box) throw new Error('This picture is empty: there is nothing to cut out. Ask measure(picture).filled first.');
  const out = blankPicture(box.right - box.left, box.bottom - box.top, box.left, box.top);
  const from = Math.max(out.left, picture.left), to = Math.min(out.left + out.width, picture.left + picture.width);
  if (to > from) for (let y = Math.max(out.top, picture.top); y < Math.min(out.top + out.height, picture.top + picture.height); y += 1) {
    const at = ((y - picture.top) * picture.width + from - picture.left) * 4;
    out.data.set(picture.data.subarray(at, at + (to - from) * 4), ((y - out.top) * out.width + from - out.left) * 4);
  }
  return out;
}

function cutRound(picture: Picture, box: Box | null, round: 'inside' | 'around'): Picture {
  if (round !== 'inside' && round !== 'around') throw new Error(`round is 'inside' (a circle in the box) or 'around' (all of the box in the circle), not '${String(round)}'.`);
  if (!box) throw new Error('This picture is empty: there is nothing to cut out.');
  const across = box.right - box.left, down = box.bottom - box.top, size = Math.round(round === 'inside' ? Math.min(across, down) : Math.hypot(across, down) * 1.06);
  const left = Math.round((box.left + box.right - size) / 2), top = Math.round((box.top + box.bottom - size) / 2), out = cut(picture, { left, top, right: left + size, bottom: top + size });
  for (let y = 0; y < out.height; y += 1) for (let x = 0; x < out.width; x += 1) out.data[(y * out.width + x) * 4 + 3]! *= Math.min(1, Math.max(0, size / 2 + 0.5 - Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2)));
  return out;
}

/** Every new pixel is the average of all that it covers. Four pixels out of many would be chance: the same photo in two sizes would not look the same when small. */
function averaged({ data, height, width }: { readonly data: Uint8Array; readonly height: number; readonly width: number }, toWidth: number, toHeight: number): { width: number; height: number; data: Uint8Array } {
  const out = new Uint8Array(toWidth * toHeight * 4), across = width / toWidth, down = height / toHeight, line = new Float64Array(toWidth * 4), sum = new Float64Array(toWidth * 4);
  const add = (share: number): void => { for (let at = 0; at < sum.length; at += 1) sum[at]! += line[at]! * share; };
  // Which new pixel each old one falls into, and how much of it: the rest goes into the next one.
  const cells = new Int32Array(width), parts = new Float64Array(width);
  for (let x = 0; x < width; x += 1) { const cell = Math.min(toWidth - 1, Math.floor(x / across)); cells[x] = cell * 4; parts[x] = cell === toWidth - 1 ? 1 : Math.min(1, (cell + 1) * across - x); }
  for (let y = 0, row = 0; y < height; y += 1) {
    line.fill(0);
    for (let x = 0, at = y * width * 4; x < width; x += 1, at += 4) {
      const to = cells[x]!, part = parts[x]!, a = data[at + 3]!, share = a * part;
      line[to]! += data[at]! * share; line[to + 1]! += data[at + 1]! * share; line[to + 2]! += data[at + 2]! * share; line[to + 3]! += share;
      if (part < 1) { const rest = a * (1 - part); line[to + 4]! += data[at]! * rest; line[to + 5]! += data[at + 1]! * rest; line[to + 6]! += data[at + 2]! * rest; line[to + 7]! += rest; }
    }
    const end = (row + 1) * down, part = row === toHeight - 1 ? 1 : Math.min(1, end - y);
    add(part);
    if (y + 1 < end && y < height - 1) continue;
    for (let x = 0; x < sum.length; x += 4) {
      const a = sum[x + 3]!, to = row * toWidth * 4 + x;
      if (a > 0) { out[to] = Math.round(sum[x]! / a); out[to + 1] = Math.round(sum[x + 1]! / a); out[to + 2] = Math.round(sum[x + 2]! / a); out[to + 3] = Math.round(a / across / down); }
    }
    sum.fill(0); row += 1;
    if (row < toHeight) add(1 - part);
  }
  return { width: toWidth, height: toHeight, data: out };
}

/** A new size. One side alone keeps the shape; with both, `fit` is 'inside' (all of it), 'cover' (cut at the edges) or 'stretch'. */
export function resize(picture: Picture, to: { readonly width?: number; readonly height?: number; readonly fit?: 'inside' | 'cover' | 'stretch' }): Picture {
  picture = checkedPicture(picture);
  if (!picture.width || !picture.height) throw new Error('This picture is empty: there is nothing to resize.');
  for (const side of ['width', 'height'] as const) if (to?.[side] !== undefined) inRange(to[side], 1, 30_000, side, 'It is in pixels, no share.');
  const { fit = 'inside' } = to ?? {}, across = (to?.width ?? Infinity) / picture.width, down = (to?.height ?? Infinity) / picture.height;
  if (!['inside', 'cover', 'stretch'].includes(fit)) throw new Error(`fit is 'inside', 'cover' or 'stretch', not '${String(fit)}'.`);
  if (!Number.isFinite(Math.min(across, down)) || Math.min(across, down) <= 0) throw new Error('resize needs a width, a height or both, in pixels.');
  const both = Number.isFinite(across) && Number.isFinite(down), scale = both && fit === 'cover' ? Math.max(across, down) : Math.min(across, down);
  const width = Math.max(1, Math.round(picture.width * (both && fit === 'stretch' ? across : scale))), height = Math.max(1, Math.round(picture.height * (both && fit === 'stretch' ? down : scale)));
  withinMost(width, height);
  let now: Rgba = { width: picture.width, height: picture.height, data: new Uint8Array(picture.data.buffer, picture.data.byteOffset, picture.data.byteLength) };
  // The resampler looks at four pixels: enough for a small step, not for a large one down.
  if (now.width > width * 2 || now.height > height * 2) now = averaged(now, Math.min(width, now.width), Math.min(height, now.height));
  if (now.width !== width || now.height !== height) now = resample(now, width, height);
  const out: Picture = { width, height, left: picture.left, top: picture.top, data: new Uint8ClampedArray(now.data) };
  if (!both || fit !== 'cover') return out;
  const left = out.left + Math.floor((width - to.width!) / 2), top = out.top + Math.floor((height - to.height!) / 2);
  return { ...cut(out, { left, top, right: left + to.width!, bottom: top + to.height! }), left: picture.left, top: picture.top };
}

/** Every pixel that is not clear, and every one of a clear picture that `fill` made, through `paint(r, g, b, a, x, y)`, which gives [r, g, b] or [r, g, b, a]. x and y are places on the canvas. */
export function change(picture: Picture, paint: (r: number, g: number, b: number, a: number, x: number, y: number) => readonly number[]): Picture {
  const { data, height, left, top, width } = checkedPicture(picture);
  if (!data.length) return picture;
  const out = blankPicture(width, height, left, top);
  const isToPaint = toPaint.has(data) && inkBox(picture) === null;
  let had = false, has = false;
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) {
    const a = data[at + 3]!;
    if (a === 0 && !isToPaint) continue;
    had ||= a > 0;
    const now = paint(data[at]!, data[at + 1]!, data[at + 2]!, a, left + x, top + y);
    if (!Array.isArray(now) || now.length < 3 || now.length > 4 || !now.every(Number.isFinite)) throw new Error('The function given to change must return [r, g, b] or [r, g, b, a], numbers from 0 to 255.');
    out.data[at] = now[0]!; out.data[at + 1] = now[1]!; out.data[at + 2] = now[2]!; out.data[at + 3] = now[3] ?? a;
    has ||= out.data[at + 3]! > 0;
  }
  // The usual reason: a part that was cut out keeps its place on the canvas, and the program counted from 0.
  if (had && !has) throw new Error(`change left nothing of this picture. In it x goes from ${left.toString()} to ${(left + width - 1).toString()} and y from ${top.toString()} to ${(top + height - 1).toString()}: places count from its own upper left corner. For a circle use cut(picture, box, { round: 'inside' }).`);
  return out;
}

export interface Measured { /** Where something is painted. */ readonly box: Box | null; /** Share of the picture that is painted, 0 to 1. */ readonly filled: number; /** The average color, and its name. */ readonly color: string | null; readonly name: string | null; /** 0 black to 1 white. */ readonly brightness: number | null }
export function measure(picture: Picture): Measured {
  const { data, height, width } = checkedPicture(picture);
  let weight = 0, r = 0, g = 0, b = 0;
  for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]!; weight += a; r += data[at]! * a; g += data[at + 1]! * a; b += data[at + 2]! * a; }
  const color = weight ? [r / weight, g / weight, b / weight] : null;
  return { box: inkBox(picture), filled: weight / 255 / Math.max(1, width * height), color: color && colorText(color), name: color && colorName(color), brightness: color && (color[0]! * 0.2126 + color[1]! * 0.7152 + color[2]! * 0.0722) / 255 };
}

const SIDES = ['top', 'right', 'bottom', 'left'];
/** Turns clockwise: quarter turns to the pixel; any other angle about the middle of where it lies, with soft edges. */
export function turn(picture: Picture, degrees: number): Picture {
  const { data, height, left, top, width } = checkedPicture(picture);
  const { cutOff, name } = picture as Picture & { readonly name?: string; readonly cutOff?: readonly string[] };
  inRange(degrees, -360, 360, 'degrees', 'It is clockwise, in degrees.');
  if (!data.length) return picture;
  // Clockwise, what was cut off at the top is cut off at the right.
  const quarter = ((degrees % 360) + 360) % 360, carried = { ...(name === undefined ? {} : { name }), ...(cutOff === undefined ? {} : { cutOff: cutOff.map((side) => SIDES[(SIDES.indexOf(side) + Math.floor(quarter / 90)) % 4] ?? side) }) };
  if (quarter === 0) return { width, height, left, top, data: data.slice(), ...carried };
  if (quarter === 90 || quarter === 180 || quarter === 270) {
    const isUpright = quarter === 180, out = blankPicture(isUpright ? width : height, isUpright ? height : width, left, top);
    // Bytes that came with a message may start anywhere; four at a time they are read only from every fourth place.
    const bytes = data.byteOffset % 4 ? data.slice() : data, from = new Uint32Array(bytes.buffer, bytes.byteOffset, width * height), to = new Uint32Array(out.data.buffer);
    for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 1) {
      to[quarter === 90 ? x * height + height - 1 - y : isUpright ? width * height - 1 - at : (width - 1 - x) * height + y] = from[at]!;
    }
    return { ...out, ...carried };
  }
  const angle = degrees * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  // Match source parity so (width - outWidth) / 2 is an exact integer and the center does not drift by half a pixel.
  let outWidth = Math.ceil(Math.abs(width * cos) + Math.abs(height * sin)) + 2;
  let outHeight = Math.ceil(Math.abs(width * sin) + Math.abs(height * cos)) + 2;
  if ((outWidth - width) % 2 !== 0) outWidth += 1;
  if ((outHeight - height) % 2 !== 0) outHeight += 1;
  const out = blankPicture(outWidth, outHeight, left + (width - outWidth) / 2, top + (height - outHeight) / 2);
  for (let y = 0; y < outHeight; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      const dx = x + 0.5 - outWidth / 2, dy = y + 0.5 - outHeight / 2;
      const u = dx * cos + dy * sin + width / 2 - 0.5, v = -dx * sin + dy * cos + height / 2 - 0.5;
      const x0 = Math.floor(u), y0 = Math.floor(v);
      if (x0 < -1 || y0 < -1 || x0 >= width || y0 >= height) continue;
      let sumR = 0, sumG = 0, sumB = 0, sumA = 0;
      for (let j = 0; j <= 1; j += 1) {
        const py = y0 + j;
        if (py < 0 || py >= height) continue;
        const wy = j ? v - y0 : 1 - v + y0;
        for (let i = 0; i <= 1; i += 1) {
          const px = x0 + i;
          if (px < 0 || px >= width) continue;
          const at = (py * width + px) * 4, alpha = data[at + 3]! * (i ? u - x0 : 1 - u + x0) * wy;
          sumA += alpha;
          sumR += data[at]! * alpha;
          sumG += data[at + 1]! * alpha;
          sumB += data[at + 2]! * alpha;
        }
      }
      if (sumA > 0) {
        const to = (y * outWidth + x) * 4;
        out.data[to] = sumR / sumA;
        out.data[to + 1] = sumG / sumA;
        out.data[to + 2] = sumB / sumA;
        out.data[to + 3] = sumA;
      }
    }
  }
  return { ...out, ...carried };
}

export interface Area extends Box { readonly width: number; readonly height: number; readonly pixels: number; readonly color: string; readonly name: string }
/** Every separate patch of pixels that `isPart(r, g, b, a, x, y)` says yes to, the largest first. Pixels that touch at a corner belong together. */
export function areas(picture: Picture, isPart: (r: number, g: number, b: number, a: number, x: number, y: number) => unknown, { min = 20 }: { min?: number } = {}): Area[] {
  const { data, height, left, top, width } = checkedPicture(picture), open = new Uint8Array(width * height), found: Area[] = [], queue: number[] = [];
  if (typeof isPart !== 'function') throw new Error('areas needs a function that says which pixels belong: areas(picture, (r, g, b, a, x, y) => r > 200).');
  inRange(min, 1, 1e9, 'min', 'It is the fewest pixels an area must have.');
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 1) if (isPart(data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!, data[at * 4 + 3]!, left + x, top + y)) open[at] = 1;
  for (let start = 0; start < open.length; start += 1) {
    if (!open[start]) continue;
    let first = width, last = 0, high = height, low = 0, pixels = 0, r = 0, g = 0, b = 0;
    open[start] = 0;
    queue.push(start);
    while (queue.length) {
      const at = queue.pop()!, x = at % width, y = (at - x) / width;
      if (x < first) first = x; if (x > last) last = x; if (y < high) high = y; if (y > low) low = y;
      pixels += 1; r += data[at * 4]!; g += data[at * 4 + 1]!; b += data[at * 4 + 2]!;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) if (open[ny * width + nx]) { open[ny * width + nx] = 0; queue.push(ny * width + nx); }
    }
    if (pixels >= min) found.push({ left: left + first, top: top + high, right: left + last + 1, bottom: top + low + 1, width: last + 1 - first, height: low + 1 - high, pixels, color: colorText([r / pixels, g / pixels, b / pixels]), name: colorName([r / pixels, g / pixels, b / pixels]) });
  }
  return found.sort((one, other) => other.pixels - one.pixels);
}
