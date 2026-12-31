/** Looks that are mechanics with numbers a wish can name: a mirror image, a shadow, glass with ribs, a mark burnt into wood. What is given stays as it is; what is painted means its alpha. */
import { lowest, shadow } from '@/lib/automation/programBox/kit/castShadow';
import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import { blankPicture, checkedPicture, cut, inkBox, inRange, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { markShadow } from '@/lib/automation/programBox/kit/whole';
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/programBox/programBox';
import { oklabOf } from '@/lib/color/oklab';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { mulberry32 } from '@/lib/pixelOps/lowPoly';
import { boxBlurSeparable } from '@/lib/pixelOps/scalarFieldFilter';
import { stippleDots } from '@/lib/pixelOps/stippleDots';

import { floorLine } from './floorLine';
import { readHow, softerOf } from './pixelFilters';

type Bytes = Uint8ClampedArray<ArrayBuffer>;
type Rgba = readonly [red: number, green: number, blue: number, cover: number];

/** No look paints more pixels than this at once. */
const MOST_PIXELS = PROGRAM_BOX_LIMITS.pixels;

const within = (value: number, least: number, most: number): number => (value < least ? least : value > most ? most : value);
/** A place past the first or the last of a row, as a mirror at that end shows it. */
const mirrored = (at: number, last: number): number => { const there = last * 2, into = there ? ((at % there) + there) % there : 0; return into > last ? there - into : into; };
const lightOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const shown = (value: unknown): string => (typeof value === 'string' ? `'${value.slice(0, 40)}'` : typeof value === 'function' ? 'a function' : Array.isArray(value) ? `[${value.slice(0, 5).map(shown).join(', ')}]` : typeof value === 'object' && value !== null ? 'an object' : String(value));

/** The options of a call that is written as `name(picture, {one, two})`: one that it does not have is refused by name. */
function optionsIn<T extends object>(given: T | null | undefined, form: string): T {
  if (given === undefined || given === null) return {} as T;
  if (typeof given !== 'object' || Array.isArray(given) || ArrayBuffer.isView(given)) throw new Error(`${form} takes its options in braces, not ${shown(given)}.`);
  const known = /\{(.*)\}/u.exec(form)![1]!.split(', '), odd = Object.keys(given).find((name) => !known.includes(name));
  if (odd !== undefined) throw new Error(`${form} knows no ${odd}: take one of these or leave it out.`);
  return given;
}

function anyColor(color: unknown, name: string, mayBeClear = false): Rgba {
  if (mayBeClear && color === 'transparent') return [0, 0, 0, 0];
  if (typeof color === 'string') {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(color.trim())?.[1];
    if (hex) { const value = Number.parseInt(hex.length === 3 ? [...hex].map((one) => one + one).join('') : hex, 16); return [value >>> 16, value >>> 8 & 255, value & 255, 255]; }
  } else if (Array.isArray(color) && (color.length === 3 || color.length === 4) && color.every((one) => typeof one === 'number' && one >= 0 && one <= 255)) {
    const [r, g, b, a = 255] = (color as number[]).map(Math.round);
    return [r!, g!, b!, a];
  }
  throw new Error(`${shown(color)} is not a color here: write ${name} as '#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] in bytes${mayBeClear ? ", or 'transparent'" : ''}.`);
}

/** Where an angle points: turned clockwise from pointing right, as `turn` turns a picture. */
function wayOf(degrees: number): readonly [across: number, down: number] {
  const turned = degrees * Math.PI / 180, even = (value: number): number => (Math.abs(value - Math.round(value)) < 1e-9 ? Math.round(value) : value);
  return [even(Math.cos(turned)), even(Math.sin(turned))];
}

function roomFor(width: number, height: number, form: string, less: string): void {
  if (width * height > MOST_PIXELS) throw new Error(`${form} would give a picture of ${width.toString()} by ${height.toString()} pixels, more than is painted at once: take ${less}.`);
}

/** Lays a color under what a pixel holds already; `cover` from 0 to 255. */
function layUnder(data: Uint8ClampedArray, at: number, r: number, g: number, b: number, cover: number): void {
  const top = data[at + 3]!;
  if (top === 255 || cover <= 0) return;
  const rest = cover * (255 - top) / 255, all = top + rest;
  data[at] = (data[at]! * top + r * rest) / all; data[at + 1] = (data[at + 1]! * top + g * rest) / all; data[at + 2] = (data[at + 2]! * top + b * rest) / all; data[at + 3] = all;
}

/** Writes the pixel that lies `share` of the way from one to another, a clear one giving no color; `light` makes it lighter or darker. */
function writeBetween(from: Uint8ClampedArray, one: number, other: number, share: number, to: Uint8ClampedArray, at: number, light = 1): void {
  const a = from[one + 3]!, b = from[other + 3]!;
  if (a === b) {
    to[at] = (from[one]! + (from[other]! - from[one]!) * share) * light; to[at + 1] = (from[one + 1]! + (from[other + 1]! - from[one + 1]!) * share) * light; to[at + 2] = (from[one + 2]! + (from[other + 2]! - from[one + 2]!) * share) * light; to[at + 3] = a;
    return;
  }
  const first = a * (1 - share), second = b * share, all = first + second, by = light / all;
  to[at] = (from[one]! * first + from[other]! * second) * by; to[at + 1] = (from[one + 1]! * first + from[other + 1]! * second) * by; to[at + 2] = (from[one + 2]! * first + from[other + 2]! * second) * by; to[at + 3] = all;
}

const isSolid = (data: Uint8ClampedArray): boolean => { for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return false; return true; };
/** Colors counted by their cover, so that a mean of pixels takes no color from clear ones. */
function byCover(data: Uint8ClampedArray): Bytes {
  const out = new Uint8ClampedArray(data.length);
  for (let at = 0; at < data.length; at += 4) {
    const cover = data[at + 3]!, share = cover / 255;
    if (cover === 255) { out[at] = data[at]!; out[at + 1] = data[at + 1]!; out[at + 2] = data[at + 2]!; out[at + 3] = 255; } else if (cover) { out[at] = data[at]! * share; out[at + 1] = data[at + 1]! * share; out[at + 2] = data[at + 2]! * share; out[at + 3] = cover; }
  }
  return out;
}
function uncountCover(data: Uint8ClampedArray): void {
  for (let at = 0; at < data.length; at += 4) { const cover = data[at + 3]!; if (cover > 0 && cover < 255) { const by = 255 / cover; data[at] = data[at]! * by; data[at + 1] = data[at + 1]! * by; data[at + 2] = data[at + 2]! * by; } }
}

/** How far a mean reaches to each side so that `passes` of it one after the other are as soft as a bell of `soft` pixels. */
const reachFor = (soft: number, passes: number): number => (Math.sqrt(12 * soft * soft / passes + 1) - 1) / 2;

/** Each pixel becomes the mean of those within `reach[row]` of it along its row; past the edge the edge goes on. */
function meanAcross(from: Uint8ClampedArray, to: Uint8ClampedArray, width: number, height: number, reach: ArrayLike<number>): void {
  const last = (width - 1) * 4;
  for (let y = 0, row = 0; y < height; y += 1, row += width * 4) {
    const far = reach[y]!;
    if (!(far > 0)) { to.set(from.subarray(row, row + width * 4), row); continue; }
    const whole = Math.floor(far), part = far - whole, by = 1 / (2 * far + 1);
    let r = 0, g = 0, b = 0, a = 0;
    for (let n = -whole; n <= whole; n += 1) { const at = row + within(n * 4, 0, last); r += from[at]!; g += from[at + 1]!; b += from[at + 2]!; a += from[at + 3]!; }
    for (let x = 0, lead = (whole + 1) * 4, tail = -whole * 4; x < width; x += 1, lead += 4, tail += 4) {
      const next = row + (lead > last ? last : lead), gone = row + (tail < 0 ? 0 : tail), before = row + (tail < 4 ? 0 : tail - 4), at = row + x * 4;
      to[at] = (r + part * (from[before]! + from[next]!)) * by; to[at + 1] = (g + part * (from[before + 1]! + from[next + 1]!)) * by; to[at + 2] = (b + part * (from[before + 2]! + from[next + 2]!)) * by; to[at + 3] = (a + part * (from[before + 3]! + from[next + 3]!)) * by;
      r += from[next]! - from[gone]!; g += from[next + 1]! - from[gone + 1]!; b += from[next + 2]! - from[gone + 2]!; a += from[next + 3]! - from[gone + 3]!;
    }
  }
}
/** The same down the columns, all of them side by side: a walk down each would wait for memory at every step. */
function meanDown(from: Uint8ClampedArray, to: Uint8ClampedArray, width: number, height: number, reach: ArrayLike<number>): void {
  const line = width * 4, sums = new Int32Array(line), rowAt = (y: number): number => within(y, 0, height - 1) * line;
  const count = (y: number, by: 1 | -1): void => { const at = rowAt(y); for (let n = 0; n < line; n += 1) sums[n]! += by * from[at + n]!; };
  let low = 0, high = -1;
  for (let y = 0, at = 0; y < height; y += 1, at += line) {
    const far = reach[y]!;
    if (!(far > 0)) { to.set(from.subarray(at, at + line), at); continue; }
    const whole = Math.floor(far), part = far - whole, by = 1 / (2 * far + 1), first = y - whole, end = y + whole;
    if (high < first || low > end) { sums.fill(0); low = first; high = first - 1; }
    while (high < end) { high += 1; count(high, 1); }
    while (low > first) { low -= 1; count(low, 1); }
    while (high > end) { count(high, -1); high -= 1; }
    while (low < first) { count(low, -1); low += 1; }
    const above = rowAt(first - 1), below = rowAt(end + 1);
    for (let n = 0; n < line; n += 1) to[at + n] = (sums[n]! + part * (from[above + n]! + from[below + n]!)) * by;
  }
}

/** As out of focus by `soft` pixels: three means along the rows and down the columns look like the bell of a soft lens. */
function softened(data: Uint8ClampedArray, width: number, height: number, soft: number): Bytes {
  const reach = new Float32Array(height).fill(reachFor(soft, 3)), solid = isSolid(data), one = solid ? data.slice() : byCover(data), two = new Uint8ClampedArray(data.length);
  for (let pass = 0; pass < 3; pass += 1) { meanAcross(one, two, width, height, reach); meanDown(two, one, width, height, reach); }
  if (!solid) uncountCover(one);
  return one;
}

/**
 * Hands `work` the values on each straight line that crosses a grid in one direction, read between the pixels, and writes what it leaves of them back between the lines.
 * `many`: values for each pixel; `goesOn`: past an edge that edge goes on, else nothing is there; `room`: how far along a line one value tells on another.
 */
function alongLines(from: ArrayLike<number>, into: Uint8ClampedArray, many: number, width: number, height: number, [across, down]: readonly [number, number], goesOn: boolean, room: number, work: (line: Float32Array, count: number) => void): void {
  const isLevel = Math.abs(across) >= Math.abs(down), long = isLevel ? width : height, short = isLevel ? height : width, step = (isLevel ? 1 : width) * many, next = (isLevel ? width : 1) * many;
  const steep = isLevel ? down / across : across / down, slope = Math.abs(steep - Math.round(steep)) < 1e-9 ? Math.round(steep) : steep, rise = slope * (long - 1);
  const line = new Float32Array((long + room * 2) * many);
  let before = new Float32Array(long * many), now = new Float32Array(long * many);
  for (let v = Math.floor(-Math.max(0, rise)), last = Math.floor(short - 1 - Math.min(0, rise)) + 1; v <= last; v += 1) {
    let first = 0, end = long - 1;
    if (slope !== 0) { const one = (-1 - v) / slope, two = (short - v) / slope; first = Math.max(0, Math.ceil(Math.min(one, two))); end = Math.min(long - 1, Math.floor(Math.max(one, two))); }
    if (first <= end) {
      // A line that goes on past the ends of the grid is read there, too: from the pixel at the edge that lies nearest.
      const start = goesOn ? first - room : Math.max(0, first - room), stop = goesOn ? end + room : Math.min(long - 1, end + room);
      for (let i = start, to = 0; i <= stop; i += 1) {
        const lies = v + slope * i, low = Math.floor(lies), share = lies - low, along = within(i, 0, long - 1) * step;
        let one = low, two = low + 1, some = 1 - share, more = share;
        if (goesOn) { one = within(one, 0, short - 1); two = within(two, 0, short - 1); } else { if (one < 0 || one >= short) { one = 0; some = 0; } if (two < 0 || two >= short) { two = 0; more = 0; } }
        const p = along + one * next, q = along + two * next;
        if (many === 4) { line[to] = from[p]! * some + from[q]! * more; line[to + 1] = from[p + 1]! * some + from[q + 1]! * more; line[to + 2] = from[p + 2]! * some + from[q + 2]! * more; line[to + 3] = from[p + 3]! * some + from[q + 3]! * more; to += 4; } else for (let c = 0; c < many; c += 1, to += 1) line[to] = from[p + c]! * some + from[q + c]! * more;
      }
      work(line, stop - start + 1);
      now.set(line.subarray((first - start) * many, (end + 1 - start) * many), first * many);
      for (let i = first; i <= end; i += 1) {
        const lies = v - 1 + slope * i, s = Math.ceil(lies), share = s - lies;
        if (s < 0 || s >= short) continue;
        const to = i * step + s * next, at = i * many, rest = 1 - share;
        if (many === 4) { into[to] = before[at]! * rest + now[at]! * share; into[to + 1] = before[at + 1]! * rest + now[at + 1]! * share; into[to + 2] = before[at + 2]! * rest + now[at + 2]! * share; into[to + 3] = before[at + 3]! * rest + now[at + 3]! * share; } else for (let c = 0; c < many; c += 1) into[to + c] = before[at + c]! * rest + now[at + c]! * share;
      }
    }
    [before, now] = [now, before];
  }
}

/** Corners cut round in place: the cover of each pixel is how much of it lies inside. */
function roundOff(data: Uint8ClampedArray, width: number, height: number, radius: number): void {
  const deep = (at: number, long: number): number => Math.max(radius - at - 0.5, at + 0.5 - (long - radius), 0);
  for (let y = 0; y < height; y += 1) {
    const dy = deep(y, height);
    if (dy <= 0) continue;
    for (let x = 0; x < width; x += 1) {
      const dx = deep(x, width);
      if (dx <= 0) { x = Math.max(x, Math.floor(width - radius) - 1); continue; }
      data[(y * width + x) * 4 + 3] = data[(y * width + x) * 4 + 3]! * within(radius + 0.5 - Math.hypot(dx, dy), 0, 1);
    }
  }
}

interface Mirrored { readonly strength?: number; readonly length?: number; readonly gap?: number; readonly blur?: number }
/** A thing whose outline is nearer to the floor than so many rows stands on it there. */
const TOUCHES = 1.5;
/** The floor line is made soft by this share of the thing's width, and is as soft as that from this share of its height on. */
const CALM = 0.25, CALM_FROM = 0.35;
/** The picture with its mirror image below it, as on a polished table: it begins where the thing meets the floor, along the whole of its foot, `strength` from 0 to 1 there, and fades out downwards over `length` of the height of what is painted, `gap` pixels below it and `blur` pixels soft; the picture grows downwards. */
function reflection(picture: Picture, how?: Mirrored): Picture {
  const form = 'reflection(picture, {strength, length, gap, blur})', { blur = 0, gap = 0, length = 0.6, strength = 0.35 } = optionsIn(how, form), of = checkedPicture(picture), { data, height, left, top, width } = of;
  inRange(strength, 0, 1, 'reflection(picture, {strength})', '0.35 is a polished table, 1 a mirror.');
  inRange(length, 0, 1, 'reflection(picture, {length})', 'It is the share of the height of what is painted over which the mirror image fades out.');
  inRange(gap, 0, 10_000, 'reflection(picture, {gap})', 'It is in pixels.');
  inRange(blur, 0, 500, 'reflection(picture, {blur})', 'It is in pixels.');
  const box = inkBox(of);
  if (!box) throw new Error('This picture is empty: there is nothing to mirror.');
  const foot = lowest(of), reach = Math.min(foot, Math.round(length * (foot - box.top + top))), low = Math.round(gap), out = blankPicture(width, Math.max(height, foot + low + reach), left, top), to = out.data;
  to.set(data);
  if (reach < 1 || strength === 0) return out;
  const { floor, under } = floorLine(of), line = width * 4, near = Array.from(floor, (at, x) => (at - under[x]! < TOUCHES ? under[x]! : at)), high = foot - box.top + top;
  // What stands high above the floor does not stand over the ends of the foot: the line that it is mirrored about grows smooth on the way up, or a rim would show a kink there.
  const calm = softerOf(width, 1, Math.max(1, (box.right - box.left) * CALM))((_, to, from) => { to.set(floor, from); });
  // The mirror image by its distance from the floor, row by row, so that it is made soft and faint alike under every column.
  let image = new Uint8ClampedArray(reach * line);
  for (let row = 0, at = 0; row < reach; row += 1) for (let x = 0; x < width; x += 1, at += 4) {
    const from = Math.min(near[x]!, floor[x]! - row) - 1 + 2 * (calm[x]! - floor[x]!) * Math.min(1, row / (high * CALM_FROM)), upper = Math.floor(from);
    if (from >= 0) writeBetween(data, (upper * width + x) * 4, (Math.min(Math.ceil(near[x]!) - 1, upper + 1) * width + x) * 4, from - upper, image, at);
  }
  if (blur > 0) image = softened(image, width, reach, blur);
  const pixel = new Uint8ClampedArray(4);
  for (let y = Math.floor(near.reduce((least, at) => Math.min(least, at), foot)) + low; y < out.height; y += 1) for (let x = 0; x < width; x += 1) {
    const row = Math.max(0, y - low - floor[x]!), above = Math.floor(row);
    if (y - low < Math.floor(near[x]!) || row >= reach) continue;
    writeBetween(image, (above * width + x) * 4, (Math.min(reach - 1, above + 1) * width + x) * 4, row - above, pixel, 0);
    if (pixel[3]) layUnder(to, (y * width + x) * 4, pixel[0]!, pixel[1]!, pixel[2]!, pixel[3]! * strength * (1 - row / reach));
  }
  return out;
}

/** So flat the kit's own shadow lies on a floor, in shares of the height of what throws it. */
const FLAT = 0.16;
/** A shadow whose rows above and below the line it stands on lie `by` times as far from that line. */
function squashed(made: Picture, foot: number, by: number): Picture {
  const { data, height, left, top, width } = made, above = Math.ceil(foot * by), out = blankPicture(width, above + Math.ceil((height - foot) * by), left, top + foot - above), sums = new Float32Array(width);
  for (let y = 0; y < out.height; y += 1) {
    // Each new row is the mean of all the old ones that it covers, and between two old ones when it covers less than one.
    const from = foot + (y - above) / by, until = from + 1 / by, middle = (from + until) / 2 - 0.5;
    sums.fill(0);
    if (by < 1) for (let row = Math.max(0, Math.floor(from)); row < Math.min(height, Math.ceil(until)); row += 1) { const share = (Math.min(until, row + 1) - Math.max(from, row)) * by; for (let x = 0; x < width; x += 1) sums[x]! += data[(row * width + x) * 4 + 3]! * share; }
    else { const low = Math.floor(middle), share = middle - low, one = within(low, 0, height - 1) * width, two = within(low + 1, 0, height - 1) * width; for (let x = 0; x < width; x += 1) sums[x] = data[(one + x) * 4 + 3]! * (1 - share) + data[(two + x) * 4 + 3]! * share; }
    for (let x = 0; x < width; x += 1) out.data[(y * width + x) * 4 + 3] = sums[x]!;
  }
  return out;
}
/** A shadow `soft` pixels softer, with the room that needs. */
function softerShadow(made: Picture, soft: number): Picture {
  const room = Math.ceil(soft * 3), width = made.width + room * 2, height = made.height + room * 2, reach = Math.max(1, Math.round(reachFor(soft, 3))), out = blankPicture(width, height, made.left - room, made.top - room);
  let cover: Float32Array = new Float32Array(width * height);
  for (let y = 0; y < made.height; y += 1) for (let x = 0; x < made.width; x += 1) cover[(y + room) * width + x + room] = made.data[(y * made.width + x) * 4 + 3]!;
  for (let pass = 0; pass < 3; pass += 1) cover = boxBlurSeparable(cover, width, height, reach);
  for (let p = 0; p < cover.length; p += 1) out.data[p * 4 + 3] = cover[p]!;
  return out;
}

interface Thrown { readonly strength?: number; readonly soft?: number; readonly squash?: number; readonly on?: 'floor' | 'wall' }
/** A picture of the soft shadow that what is painted throws where it stands, to lay under it: `on` a 'floor' or a 'wall', `strength` from 0 to 1, `soft` pixels softer than it is by itself, and `squash` how far back it reaches on a floor, in shares of the height of what throws it. */
function contactShadow(picture: Picture, how?: Thrown): Picture {
  const form = 'contactShadow(picture, {strength, soft, squash, on})', { on = 'floor', soft = 0, squash, strength } = optionsIn(how, form), of = checkedPicture(picture), box = inkBox(of);
  if (on !== 'floor' && on !== 'wall') throw new Error(`contactShadow(picture, {on}) is 'floor' or 'wall', not ${shown(on)}.`);
  if (strength !== undefined) inRange(strength, 0, 1, 'contactShadow(picture, {strength})', 'By itself it is 0.72 on a floor and 0.5 on a wall.');
  inRange(soft, 0, 500, 'contactShadow(picture, {soft})', 'It is how many pixels softer the shadow is than by itself.');
  if (squash !== undefined && on === 'wall') throw new Error("contactShadow(picture, {squash}) is how flat a shadow lies on a floor: leave it out with on: 'wall'.");
  if (squash !== undefined) inRange(squash, 0.02, 1, 'contactShadow(picture, {squash})', `It is how far back the shadow reaches, in shares of the height of what throws it: by itself ${FLAT.toString()}.`);
  if (!box) throw new Error('This picture is empty: there is nothing that throws a shadow.');
  const thing = box.right - box.left === of.width && box.bottom - box.top === of.height ? of : cut(of, box), own = shadow(thing, { on, ...(strength === undefined ? {} : { strength }) });
  let made: Picture = own;
  if (squash !== undefined && squash !== FLAT) made = squashed(made, Math.round(thing.top + lowest(thing) - made.top), squash / FLAT);
  if (soft > 0) made = softerShadow(made, soft);
  return made === own ? own : markShadow({ ...made, name: own.name });
}

interface Stretched { readonly angle?: number; readonly length?: number; readonly color?: unknown; readonly opacity?: number }
/** The picture on a flat shadow that stretches away from what is painted, as in flat design: `angle` in degrees clockwise from pointing right (45 falls to the lower right, 135, as it is by itself, to the lower left), `length` in pixels, as long as the thing is large by itself, in `color` at `opacity` from 0 to 1; the picture grows by the shadow. */
function longShadow(picture: Picture, how?: Stretched): Picture {
  const form = 'longShadow(picture, {angle, length, color, opacity})', { angle = 135, color = '#000000', length, opacity = 0.25 } = optionsIn(how, form), of = checkedPicture(picture), { data, height, left, top, width } = of, box = inkBox(of);
  const [r, g, b, cover] = anyColor(color, 'color');
  inRange(angle, -360, 360, 'longShadow(picture, {angle})', 'It is in degrees clockwise from pointing right: 45 falls to the lower right, 135 to the lower left.');
  inRange(opacity, 0, 1, 'longShadow(picture, {opacity})', '0.25 is the usual flat shadow.');
  if (!box) throw new Error('This picture is empty: there is nothing that throws a shadow.');
  const long = length ?? Math.max(box.right - box.left, box.bottom - box.top);
  inRange(long, 1, 30_000, 'longShadow(picture, {length})', 'It is in pixels.');
  const way = wayOf(angle), moreX = Math.ceil(Math.abs(way[0] * long) - 1e-9), moreY = Math.ceil(Math.abs(way[1] * long) - 1e-9), offX = way[0] < 0 ? moreX : 0, offY = way[1] < 0 ? moreY : 0;
  roomFor(width + moreX, height + moreY, form, 'a shorter length');
  const out = blankPicture(width + moreX, height + moreY, left - offX, top - offY), to = out.data;
  for (let y = 0; y < height; y += 1) to.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + offY) * out.width + offX) * 4);
  // Only where the shadow can fall: what is painted, and as far from it as the shadow is long.
  const x0 = box.left - left, y0 = box.top - top, wide = box.right - box.left + moreX, high = box.bottom - box.top + moreY, shape = new Uint8Array(wide * high), cast = new Uint8ClampedArray(wide * high);
  for (let y = 0; y < box.bottom - box.top; y += 1) for (let x = 0; x < box.right - box.left; x += 1) shape[(y + offY) * wide + x + offX] = data[((y + y0) * width + x + x0) * 4 + 3]!;
  const isLevel = Math.abs(way[0]) >= Math.abs(way[1]), along = isLevel ? way[0] : way[1], far = long * Math.abs(along), whole = Math.floor(far + 1e-9), part = Math.max(0, far - whole), queue = new Int32Array(Math.max(wide, high)), most = new Float32Array(Math.max(wide, high));
  alongLines(shape, cast, 1, wide, high, way, false, whole + 2, (line, count) => {
    // The largest value up to `far` behind each place, seen against the way the shadow falls; its far end lies between two pixels.
    if (along < 0) line.subarray(0, count).reverse();
    for (let i = 0, head = 0, tail = 0; i < count; i += 1) {
      while (tail > head && line[queue[tail - 1]!]! <= line[i]!) tail -= 1;
      queue[tail] = i; tail += 1;
      if (queue[head]! < i - whole) head += 1;
      most[i] = Math.max(line[queue[head]!]!, (i >= whole ? line[i - whole]! * (1 - part) : 0) + (i > whole ? line[i - whole - 1]! * part : 0));
    }
    line.set(most.subarray(0, count));
    if (along < 0) line.subarray(0, count).reverse();
  });
  // Of a pixel that the thing covers in part, the shadow shows only in what is left: where it does not reach past the thing, no dark rim stands.
  for (let y = 0; y < high; y += 1) for (let x = 0, p = y * wide, at = ((y + y0) * out.width + x0) * 4; x < wide; x += 1, p += 1, at += 4) {
    const own = to[at + 3]!, rest = (cast[p]! - own) * opacity * cover / 255, all = own + rest;
    if (rest <= 0) continue;
    to[at] = (to[at]! * own + r * rest) / all; to[at + 1] = (to[at + 1]! * own + g * rest) / all; to[at + 2] = (to[at + 2]! * own + b * rest) / all; to[at + 3] = all;
  }
  return out;
}

/** The picture with its corners cut round by `radius` pixels, clear outside of them. */
function roundCorners(picture: Picture, radius: number | { readonly radius?: number }, how?: undefined): Picture {
  readHow(how, [], 'roundCorners(picture, radius)');
  const { data, height, left, top, width } = checkedPicture(picture), given = typeof radius === 'object' && radius !== null ? optionsIn(radius, 'roundCorners(picture, {radius})').radius : radius, out = data.slice();
  roundOff(out, width, height, inRange(given, 0, Math.min(width, height) / 2, 'roundCorners(picture, radius)', 'It is in pixels, at most half of the shorter side; circleCrop cuts a whole circle.'));
  return { width, height, left, top, data: out };
}

interface Round { readonly center?: readonly number[] | { readonly x: number; readonly y: number }; readonly radius?: number }
/** A round cut-out of the picture, clear outside of the circle: around `center` [x, y] with `radius`, both in pixels, and by itself the largest circle that fits around the middle. */
function circleCrop(picture: Picture, how?: Round): Picture {
  const form = 'circleCrop(picture, {center, radius})', { center, radius } = optionsIn(how, form), of = checkedPicture(picture), { height, left, top, width } = of;
  if (center === null) throw new Error('circleCrop(picture, {center}) is a place [x, y] in pixels of the picture, not null.');
  const [x, y] = center === undefined ? [width / 2, height / 2] : Array.isArray(center) ? center as readonly unknown[] : [(center as { x?: unknown }).x, (center as { y?: unknown }).y];
  if (center !== undefined && Array.isArray(center) && center.length !== 2) throw new Error(`circleCrop(picture, {center}) is a place [x, y] in pixels of the picture, not ${shown(center)}.`);
  const cx = inRange(x, 0, width, 'circleCrop(picture, {center}) x', 'It counts the pixels of the picture, like [120, 80].'), cy = inRange(y, 0, height, 'circleCrop(picture, {center}) y', 'It counts the pixels of the picture, like [120, 80].');
  const reach = radius ?? Math.max(0.5, Math.min(cx, cy, width - cx, height - cy));
  inRange(reach, 0.5, 15_000, 'circleCrop(picture, {radius})', 'It is in pixels.');
  const size = Math.max(1, Math.round(reach * 2));
  roomFor(size, size, form, 'a smaller radius');
  const fromLeft = left + Math.round(cx - size / 2), fromTop = top + Math.round(cy - size / 2);
  return cut(of, { left: fromLeft, top: fromTop, right: fromLeft + size, bottom: fromTop + size }, { round: 'inside' });
}

/** A border is so wide by itself, in shares of the longer side. */
const BORDER = 0.04;
interface Framed { readonly width?: number; readonly color?: unknown; readonly radius?: number; readonly bottom?: number }
/** The picture with a border around it: `width` pixels wide in `color`, its outer corners round by `radius`, and with `bottom` wider below, as the foot of an instant photo; the picture grows by the border. */
function frame(picture: Picture, how?: Framed | number, more?: Omit<Framed, 'width'>): Picture {
  const form = 'frame(picture, {width, color, radius, bottom})';
  if (typeof how !== 'number' && more !== undefined) throw new Error(`${form} takes its options once, in one pair of braces; only a width by itself may stand before them, like frame(picture, 20, {color: '#ffffff'}).`);
  const { bottom, color = '#ffffff', radius = 0, width: given } = typeof how === 'number' ? { ...optionsIn<Framed>(more, form), width: how } : optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture);
  const side = Math.round(inRange(given ?? Math.max(1, Math.round(Math.max(width, height) * BORDER)), 0, 10_000, 'frame(picture, {width})', 'It is in pixels.')), foot = Math.round(inRange(bottom ?? side, 0, 10_000, 'frame(picture, {bottom})', 'It is in pixels; wider than width it is the foot of an instant photo.'));
  const [r, g, b, cover] = anyColor(color, 'color', true), wide = width + side * 2, high = height + side + foot;
  inRange(radius, 0, Math.min(wide, high) / 2, 'frame(picture, {radius})', 'It is in pixels, at most half of the shorter side of the picture with its border.');
  roomFor(wide, high, form, 'a narrower border');
  const out = blankPicture(wide, high, left - side, top - side), to = out.data;
  if (cover) new Uint32Array(to.buffer).fill((cover << 24 | b << 16 | g << 8 | r) >>> 0);
  for (let y = 0; y < height; y += 1) to.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + side) * wide + side) * 4);
  if (radius > 0) roundOff(to, wide, high, radius);
  return out;
}

/** The picture with each pixel taken from elsewhere: `rule(x, y)` gets the place of a pixel and gives the place [fromX, fromY] it is taken from, both in shares from 0 to 1 of the picture and read between the pixels; outside of the picture nothing is there. */
function displace(picture: Picture, rule: (x: number, y: number) => readonly number[], how?: undefined): Picture {
  readHow(how, [], 'displace(picture, rule)');
  const { data, height, left, top, width } = checkedPicture(picture), out = blankPicture(width, height, left, top), to = out.data;
  if (typeof rule !== 'function') throw new Error(`displace(picture, rule) needs a rule that says where each pixel comes from, like (x, y) => [x + 0.02 * Math.sin(y * 40), y], not ${shown(rule)}.`);
  for (let y = 0, at = 0; y < height; y += 1) {
    const down = (y + 0.5) / height;
    for (let x = 0; x < width; x += 1, at += 4) {
      const place = rule((x + 0.5) / width, down), fromX = place?.[0] as number, fromY = place?.[1] as number;
      if (!(fromX - fromX === 0) || !(fromY - fromY === 0)) throw new Error(`The rule given to displace must return [fromX, fromY], two numbers in shares of the picture like [x + 0.01, y]; at ${x.toString()}, ${y.toString()} it gave ${shown(place)}.`);
      const u = fromX * width - 0.5, v = fromY * height - 0.5, x0 = Math.floor(u), y0 = Math.floor(v);
      if (x0 < -1 || y0 < -1 || x0 >= width || y0 >= height) continue;
      const tx = u - x0, ty = v - y0;
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < 2; j += 1) {
        const py = y0 + j, wy = j ? ty : 1 - ty;
        if (py < 0 || py >= height || wy === 0) continue;
        for (let i = 0; i < 2; i += 1) {
          const px = x0 + i, share = (i ? tx : 1 - tx) * wy;
          if (px < 0 || px >= width || share === 0) continue;
          const p = (py * width + px) * 4, cover = data[p + 3]! * share;
          r += data[p]! * cover; g += data[p + 1]! * cover; b += data[p + 2]! * cover; a += cover;
        }
      }
      if (a > 0) { to[at] = r / a; to[at + 1] = g / a; to[at + 2] = b / a; to[at + 3] = a; }
    }
  }
  return out;
}

interface Waved { readonly size?: number; readonly strength?: number; readonly way?: 'across' | 'down' }
/** The picture in waves: `size` is the length of one wave in pixels, `strength` from 0 to 1 how high it is, and `way` 'across' moves each column up and down, 'down' each row left and right; past an edge the picture is mirrored. */
function ripple(picture: Picture, how?: Waved): Picture {
  const form = 'ripple(picture, {size, strength, way})', { size, strength = 0.25, way = 'across' } = optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture), out = blankPicture(width, height, left, top), to = out.data;
  const long = inRange(size ?? Math.max(4, Math.round(Math.max(width, height) / 20)), 2, 30_000, 'ripple(picture, {size})', 'It is the length of one wave, in pixels.');
  inRange(strength, 0, 1, 'ripple(picture, {strength})', 'At 1 a wave is as high as it is long.');
  if (way !== 'across' && way !== 'down') throw new Error(`ripple(picture, {way}) is 'across' or 'down', not ${shown(way)}.`);
  const isAcross = way === 'across', run = isAcross ? width : height, other = isAcross ? height : width, step = isAcross ? width * 4 : 4, whole = new Int32Array(run), part = new Float32Array(run);
  for (let n = 0; n < run; n += 1) { const from = -strength * long / 2 * Math.sin(2 * Math.PI * n / long), even = Math.abs(from - Math.round(from)) < 1e-9 ? Math.round(from) : from; whole[n] = Math.floor(even); part[n] = even - Math.floor(even); }
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) {
    const n = isAcross ? x : y, m = (isAcross ? y : x) + whole[n]!, base = at - (isAcross ? y : x) * step, isInside = m >= 0 && m < other - 1;
    writeBetween(data, base + (isInside ? m : mirrored(m, other - 1)) * step, base + (isInside ? m + 1 : mirrored(m + 1, other - 1)) * step, part[n]!, to, at);
  }
  return out;
}

/** Glass has so many ribs by itself, and between two of them it is so much darker at full strength. */
const RIBS = 24, GROOVE = 0.35;
interface Ribbed { readonly ribs?: number; readonly strength?: number }
/** The picture as seen through glass with upright ribs: `ribs` of them side by side, 24 by itself, each bending what lies behind it by `strength` from 0 to 1 and a little darker towards its edges. */
function flutedGlass(picture: Picture, how?: Ribbed): Picture {
  const form = 'flutedGlass(picture, {ribs, strength})', { ribs: given, strength = 0.6 } = optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture), out = blankPicture(width, height, left, top), to = out.data;
  const ribs = inRange(given ?? Math.min(RIBS, width), 1, Math.max(1, width), 'flutedGlass(picture, {ribs})', 'It is how many ribs stand side by side, at most one for each pixel across.');
  inRange(strength, 0, 1, 'flutedGlass(picture, {strength})', 'At 1 a rib shows three times its own width of what lies behind it.');
  const rib = width / ribs, one = new Int32Array(width), two = new Int32Array(width), part = new Float32Array(width), light = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const inRib = ((x + 0.5) / rib % 1) * 2 - 1, from = mirrored(x + strength * rib * inRib, width - 1), low = Math.floor(from);
    one[x] = low * 4; two[x] = Math.min(width - 1, low + 1) * 4; part[x] = from - low; light[x] = 1 - GROOVE * strength * inRib * inRib;
  }
  for (let y = 0, at = 0, row = 0; y < height; y += 1, row += width * 4) for (let x = 0; x < width; x += 1, at += 4) writeBetween(data, row + one[x]!, row + two[x]!, part[x]!, to, at, light[x]);
  return out;
}

/** By itself the softest part of a picture is so soft, in shares of its longer side. */
const SOFTEST = 0.012;
interface Tilted { readonly center?: number; readonly band?: number; readonly blur?: number }
/** The picture sharp in a level band and softer above and below it, which makes a scene look like a small model: `center` is where the band lies from 0 at the top to 1 at the bottom, `band` how much of the height it takes, `blur` how soft the picture is farthest from it, in pixels. */
function tiltShift(picture: Picture, how?: Tilted): Picture {
  const form = 'tiltShift(picture, {center, band, blur})', { band = 0.3, blur, center = 0.5 } = optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture), most = blur ?? Math.max(2, Math.max(width, height) * SOFTEST);
  inRange(center, 0, 1, 'tiltShift(picture, {center})', '0 is the top of the picture, 1 its bottom.');
  inRange(band, 0, 1, 'tiltShift(picture, {band})', 'It is the share of the height that stays sharp.');
  inRange(most, 0, 500, 'tiltShift(picture, {blur})', 'It is in pixels.');
  const middle = center * height, half = band * height / 2, far = Math.max(middle, height - middle) - half, reach = new Float32Array(height), line = width * 4;
  for (let y = 0; y < height; y += 1) reach[y] = far > 0 ? reachFor(most * within((Math.abs(y + 0.5 - middle) - half) / far, 0, 1), 2) : 0;
  if (!reach.some((one) => one > 0)) return { width, height, left, top, data: data.slice() };
  const solid = isSolid(data), one = solid ? data.slice() : byCover(data), two = new Uint8ClampedArray(data.length);
  for (let pass = 0; pass < 2; pass += 1) { meanAcross(one, two, width, height, reach); meanDown(two, one, width, height, reach); }
  if (!solid) uncountCover(one);
  for (let y = 0; y < height; y += 1) if (!reach[y]) one.set(data.subarray(y * line, (y + 1) * line), y * line);
  return { width, height, left, top, data: one };
}

/** By itself a picture is smeared over so much of its longer side. */
const SMEAR = 0.02;
interface Moved { readonly angle?: number; readonly length?: number }
/** The picture smeared along a line, as by movement: over `length` pixels, the line turned by `angle` degrees clockwise from level. */
function motion(picture: Picture, how?: Moved): Picture {
  const form = 'motion(picture, {angle, length})', { angle = 0, length } = optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture), long = length ?? Math.max(3, Math.round(Math.max(width, height) * SMEAR));
  inRange(angle, -360, 360, 'motion(picture, {angle})', 'It is in degrees clockwise from level: 0 smears to the sides, 90 up and down.');
  inRange(long, 1, 5000, 'motion(picture, {length})', 'It is how many pixels each pixel is smeared over.');
  const way = wayOf(angle), far = Math.max(0, (long * Math.max(Math.abs(way[0]), Math.abs(way[1])) - 1) / 2);
  if (far === 0) return { width, height, left, top, data: data.slice() };
  const solid = isSolid(data), from = solid ? data : byCover(data), out = new Uint8ClampedArray(data.length);
  if (way[1] === 0) meanAcross(from, out, width, height, new Float32Array(height).fill(far));
  else if (way[0] === 0) meanDown(from, out, width, height, new Float32Array(height).fill(far));
  else {
    const whole = Math.floor(far), part = far - whole, by = 1 / (2 * far + 1), room = whole + 2, mean = new Float32Array((Math.max(width, height) + room * 2) * 4);
    alongLines(from, out, 4, width, height, way, true, room, (line, count) => {
      const last = (count - 1) * 4;
      let r = 0, g = 0, b = 0, a = 0;
      for (let n = -whole; n <= whole; n += 1) { const at = within(n * 4, 0, last); r += line[at]!; g += line[at + 1]!; b += line[at + 2]!; a += line[at + 3]!; }
      for (let at = 0, lead = (whole + 1) * 4, tail = -whole * 4; at <= last; at += 4, lead += 4, tail += 4) {
        const next = lead > last ? last : lead, gone = tail < 0 ? 0 : tail, before = tail < 4 ? 0 : tail - 4;
        mean[at] = (r + part * (line[before]! + line[next]!)) * by; mean[at + 1] = (g + part * (line[before + 1]! + line[next + 1]!)) * by; mean[at + 2] = (b + part * (line[before + 2]! + line[next + 2]!)) * by; mean[at + 3] = (a + part * (line[before + 3]! + line[next + 3]!)) * by;
        r += line[next]! - line[gone]!; g += line[next + 1]! - line[gone + 1]!; b += line[next + 2]! - line[gone + 2]!; a += line[next + 3]! - line[gone + 3]!;
      }
      line.set(mean.subarray(0, count * 4));
    });
  }
  if (!solid) uncountCover(out);
  return { width, height, left, top, data: out };
}

/** Every shade between paper and ink, 256 of them, four bytes each. */
function shadesBetween(ink: Rgba, paper: Rgba): Uint8ClampedArray {
  const shades = new Uint8ClampedArray(1024);
  for (let level = 0; level < 256; level += 1) {
    const over = ink[3] / 255 * level / 255, under = paper[3] / 255 * (1 - over), all = over + under;
    for (let c = 0; c < 3; c += 1) shades[level * 4 + c] = all ? (ink[c]! * over + paper[c]! * under) / all : 0;
    shades[level * 4 + 3] = all * 255;
  }
  return shades;
}

/** Around a pixel the lightness is read so far to each side, in shares of the longer side. A pixel that is darker than that by so much is drawn in full: the first where every detail is wanted, the second where only the strongest; and at its faintest from this share of that on. */
const AROUND = 0.002, FULL_AT = [0.08, 0.5] as const, FAINTEST = 0.15;
interface Drawn { readonly ink?: unknown; readonly paper?: unknown; readonly detail?: number }
/** The edges of the picture as pencil lines of `ink` on a sheet of `paper`: `detail` from 0 for only the strongest edges to 1 for every faint one, and `paper` 'transparent' leaves only the lines. */
function sketch(picture: Picture, how?: Drawn): Picture {
  const form = 'sketch(picture, {ink, paper, detail})', { detail = 0.5, ink = '#222222', paper = '#ffffff' } = optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture), shades = shadesBetween(anyColor(ink, 'ink'), anyColor(paper, 'paper', true));
  inRange(detail, 0, 1, 'sketch(picture, {detail})', '0 draws only the strongest edges, 1 every faint one.');
  const many = width * height, light = new Float32Array(many), out = new Uint8ClampedArray(many * 4), near = Math.max(1, Math.round(Math.max(width, height) * AROUND));
  for (let p = 0, at = 0; p < many; p += 1, at += 4) { const cover = data[at + 3]!; light[p] = (lightOf(data[at]!, data[at + 1]!, data[at + 2]!) * cover + 255 * (255 - cover)) / 255; }
  const around = boxBlurSeparable(boxBlurSeparable(light, width, height, near), width, height, near), full = FULL_AT[1] + (FULL_AT[0] - FULL_AT[1]) * detail, least = full * FAINTEST;
  for (let p = 0, at = 0; p < many; p += 1, at += 4) {
    const darker = 1 - light[p]! / Math.max(1, around[p]!), shade = darker <= least ? 0 : darker >= full ? 1020 : Math.round((darker - least) / (full - least) * 255) * 4;
    out[at] = shades[shade]!; out[at + 1] = shades[shade + 1]!; out[at + 2] = shades[shade + 2]!; out[at + 3] = shades[shade + 3]!;
  }
  return { width, height, left, top, data: out };
}

/** The height of a surface is read so far to each side, in shares of the longer side. */
const RELIEF_STEP = 1 / 800;
interface Pressed { readonly depth?: number; readonly angle?: number }
/** The shapes of the picture as a gray relief, as if pressed into a surface: light is height, `depth` from 0 to 1 is how strong the relief is, and the light falls along `angle` in degrees clockwise from pointing right; middle gray is flat, so it lays over a surface as an overlay. */
function emboss(picture: Picture, how?: Pressed): Picture {
  const form = 'emboss(picture, {depth, angle})', { angle = 135, depth = 0.5 } = optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture), many = width * height, high = new Float32Array(many), out = new Uint8ClampedArray(many * 4);
  inRange(depth, 0, 1, 'emboss(picture, {depth})', '0 is flat, 1 the strongest relief.');
  inRange(angle, -360, 360, 'emboss(picture, {angle})', 'It is the way the light falls, in degrees clockwise from pointing right: 45 comes from the upper left.');
  const [across, down] = wayOf(angle), step = Math.max(1, Math.round(Math.max(width, height) * RELIEF_STEP)), by = depth * 4;
  for (let p = 0, at = 0; p < many; p += 1, at += 4) high[p] = data[at + 3]! / 255 * (255 + lightOf(data[at]!, data[at + 1]!, data[at + 2]!)) / 2;
  for (let y = 0, p = 0; y < height; y += 1) {
    const above = within(y - step, 0, height - 1) * width, below = within(y + step, 0, height - 1) * width;
    for (let x = 0; x < width; x += 1, p += 1) {
      const gray = 128 + by * (across * (high[p - x + Math.min(width - 1, x + step)]! - high[p - x + Math.max(0, x - step)]!) + down * (high[below + x]! - high[above + x]!));
      out[p * 4] = gray; out[p * 4 + 1] = gray; out[p * 4 + 2] = gray; out[p * 4 + 3] = data[p * 4 + 3]!;
    }
  }
  return { width, height, left, top, data: out };
}

/** What is left of red, green and blue where a mark is burnt in at full depth; beside it the surface is scorched by this share of that, as far as `edge` times this share of the longer side of the mark. */
const BURNT = [0.32, 0.2, 0.12] as const, SCORCHED = 0.5, SPREADS = 0.04;
interface Burnt { readonly mask?: unknown; readonly depth?: number; readonly edge?: number }
/** The picture with a mask burnt or engraved into its surface: darker and browner inside by `depth` from 0 to 1, scorched around it as far as `edge` from 0 to 1 says, and with the grain of the surface kept. */
function burn(picture: Picture, mask: unknown, how?: Omit<Burnt, 'mask'>): Picture {
  const isAllInOne = how === undefined && typeof mask === 'object' && mask !== null && !(mask instanceof Mask) && 'mask' in mask;
  const { depth = 0.6, edge = 0.3, mask: mark }: Burnt = isAllInOne ? optionsIn(mask as Burnt, 'burn(picture, {mask, depth, edge})') : { ...optionsIn(how, 'burn(picture, mask, {depth, edge})'), mask }, of = checkedPicture(picture), { data, height, left, top, width } = of;
  if (mark === undefined || mark === null) throw new Error('burn(picture, mask) needs the mask of what is burnt in: a mask of this picture, a box, an outline, or a grid of numbers as large as the picture.');
  if (mark instanceof Mask && (mark.width !== width || mark.height !== height)) throw new Error(`This mask is ${mark.width.toString()} by ${mark.height.toString()} and the picture ${width.toString()} by ${height.toString()}: a mask belongs to the picture it was made of.`);
  inRange(depth, 0, 1, 'burn(picture, mask, {depth})', '0.6 is a clear brand, 1 is charred.');
  inRange(edge, 0, 1, 'burn(picture, mask, {edge})', '0 is a clean cut, 1 scorches far around it.');
  const found = maskOf(of, mark), cover = found.data, box = found.box, out = data.slice();
  if (!box.right) throw new Error('This mask is empty, so there is nothing to burn in.');
  const soft = edge * SPREADS * Math.max(box.right - box.left, box.bottom - box.top), reach = Math.round(reachFor(soft, 3)), room = reach * 3 + 1;
  const x0 = Math.max(0, box.left - room), y0 = Math.max(0, box.top - room), wide = Math.min(width, box.right + room) - x0, high = Math.min(height, box.bottom + room) - y0;
  let around: Float32Array = new Float32Array(wide * high);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) around[y * wide + x] = cover[(y + y0) * width + x + x0]! / 255;
  if (reach > 0) for (let pass = 0; pass < 3; pass += 1) around = boxBlurSeparable(around, wide, high, reach);
  for (let y = 0; y < high; y += 1) for (let x = 0, p = (y + y0) * width + x0; x < wide; x += 1, p += 1) {
    const inside = cover[p]! / 255, much = depth * (inside + (reach > 0 ? (1 - inside) * Math.min(1, around[y * wide + x]! * 2) * SCORCHED : 0));
    if (much > 0) for (let c = 0; c < 3; c += 1) out[p * 4 + c] = data[p * 4 + c]! * (1 - much * (1 - BURNT[c]!));
  }
  return { width, height, left, top, data: out };
}

interface Leaked { readonly color?: unknown; readonly at?: string; readonly size?: number; readonly strength?: number }
/** The picture with warm light falling in from a side or a corner, added to its own as on film: `at` names the side in words like 'top right' or 'left', `size` from 0 to 1 is how far the light reaches in shares of the longer side, `strength` from 0 to 1 how bright it is, in `color`, which it keeps on a light ground too. */
function lightLeak(picture: Picture, how?: Leaked): Picture {
  const form = 'lightLeak(picture, {color, at, size, strength})', { at = 'top right', color = '#ff8a3c', size = 0.5, strength = 0.5 } = optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture), out = data.slice();
  const glow = anyColor(color, 'color'), words = typeof at === 'string' ? at.replace(/([a-z])([A-Z])/gu, '$1 $2').toLowerCase().split(/[\s,_-]+/u).filter(Boolean) : [], sides = ['top', 'bottom', 'left', 'right'];
  if (!words.length || words.length > 2 || !words.every((word) => sides.includes(word)) || (words.includes('top') && words.includes('bottom')) || (words.includes('left') && words.includes('right')) || words[0] === words[1]) throw new Error(`lightLeak(picture, {at}) is a side or a corner in words, like 'top', 'left' or 'bottom right', not ${shown(at)}.`);
  inRange(size, 0, 1, 'lightLeak(picture, {size})', 'It is how far the light reaches, in shares of the longer side.');
  inRange(strength, 0, 1, 'lightLeak(picture, {strength})', '0.5 is a soft glow, 1 burns out the edge.');
  const reach = size * Math.max(width, height), fromX = words.includes('left') ? 0 : words.includes('right') ? width : -1, fromY = words.includes('top') ? 0 : words.includes('bottom') ? height : -1;
  if (reach <= 0 || strength === 0) return { width, height, left, top, data: out };
  for (let y = 0, p = 0; y < height; y += 1) {
    const dy = fromY < 0 ? 0 : Math.abs(y + 0.5 - fromY);
    if (dy >= reach) { p += width * 4; continue; }
    for (let x = 0; x < width; x += 1, p += 4) {
      const dx = fromX < 0 ? 0 : Math.abs(x + 0.5 - fromX), far = (dx && dy ? Math.hypot(dx, dy) : dx + dy) / reach;
      if (far >= 1) continue;
      const lit = strength * (1 - far) * (1 - far) * glow[3] / 255;
      const r = data[p]! + glow[0] * lit, g = data[p + 1]! + glow[1] * lit, b = data[p + 2]! + glow[2] * lit, over = Math.max(r, g, b);
      // On a light ground every color would run into white: it keeps its own, as on film, by what is too much for the strongest.
      const held = over > 255 ? 255 / over : 1;
      out[p] = r * held; out[p + 1] = g * held; out[p + 2] = b * held;
    }
  }
  return { width, height, left, top, data: out };
}

/** At full strength red and blue stand so far apart from green, a band of rows is at most so high, and it is shifted by up to so much; all in shares of the width or the height. */
const APART = 0.01, BAND = 0.08, SHIFTED = 0.25;
interface Glitched { readonly strength?: number; readonly seed?: number }
/** The picture as a broken signal shows it: bands of rows shifted sideways and coming in again at the other side, red and blue pulled apart, both by `strength` from 0 to 1; the same `seed` gives the same picture. */
function glitch(picture: Picture, how?: Glitched): Picture {
  const form = 'glitch(picture, {strength, seed})', { seed = 1, strength = 0.3 } = optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture), out = new Uint8ClampedArray(data.length);
  inRange(strength, 0, 1, 'glitch(picture, {strength})', '0 changes nothing, 1 tears the picture apart.');
  inRange(seed, 0, 4_294_967_295, 'glitch(picture, {seed})', 'It is a whole number: another one gives another picture.');
  const next = mulberry32(seed), apart = strength > 0 ? Math.max(1, Math.round(strength * width * APART)) : 0, highest = Math.max(1, Math.round(height * BAND)), wrapped = (x: number): number => ((x % width) + width) % width;
  for (let y = 0; y < height;) {
    const rows = 1 + Math.floor(next() * highest), shift = next() < strength ? Math.round((next() * 2 - 1) * strength * width * SHIFTED) : 0;
    for (const end = Math.min(height, y + rows); y < end; y += 1) {
      const row = y * width * 4;
      for (let x = 0, at = row; x < width; x += 1, at += 4) {
        const red = row + wrapped(x - shift - apart) * 4, green = row + wrapped(x - shift) * 4, blue = row + wrapped(x - shift + apart) * 4, a = data[red + 3]!, b = data[green + 3]!, c = data[blue + 3]!, all = Math.max(a, b, c);
        if (!all) continue;
        out[at] = data[red]! * a / all; out[at + 1] = data[green + 1]! * b / all; out[at + 2] = data[blue + 2]! * c / all; out[at + 3] = all;
      }
    }
  }
  return { width, height, left, top, data: out };
}

/** Colors are told apart in cells of four steps of each of red, green and blue. */
const CELLS = 64;
/** The picture with each pixel in the nearest of `colors` as the eye sees it, a list of two inks or more, for a print of few inks; what is clear stays clear. */
function threeColors(picture: Picture, colors: readonly unknown[] | { readonly colors?: readonly unknown[] }, how?: undefined): Picture {
  readHow(how, [], 'threeColors(picture, colors)');
  const { data, height, left, top, width } = checkedPicture(picture), list = Array.isArray(colors) ? colors as readonly unknown[] : optionsIn(colors as { colors?: readonly unknown[] }, 'threeColors(picture, {colors})').colors;
  if (!Array.isArray(list) || list.length < 2 || list.length > 256) throw new Error(`threeColors(picture, colors) needs a list of 2 to 256 colors, like ['#1d3557', '#e63946', '#f1faee'], not ${shown(list)}.`);
  const inks = list.map((one) => anyColor(one, 'each of colors')), seen = inks.map(([r, g, b]) => oklabOf(SRGB8_TO_LINEAR[r]!, SRGB8_TO_LINEAR[g]!, SRGB8_TO_LINEAR[b]!)), nearest = new Int16Array(CELLS ** 3), out = data.slice();
  const nearestTo = (r: number, g: number, b: number): number => {
    const [l, a, blue] = oklabOf(SRGB8_TO_LINEAR[r]!, SRGB8_TO_LINEAR[g]!, SRGB8_TO_LINEAR[b]!);
    let best = Infinity, ink = 0;
    for (let n = 0; n < seen.length; n += 1) { const far = (seen[n]![0] - l) ** 2 + (seen[n]![1] - a) ** 2 + (seen[n]![2] - blue) ** 2; if (far < best) { best = far; ink = n; } }
    return ink;
  };
  for (let cell = 0; cell < nearest.length; cell += 1) nearest[cell] = nearestTo((cell >> 12) * 4 + 2, (cell >> 6 & 63) * 4 + 2, (cell & 63) * 4 + 2);
  // An ink itself stays that ink; where another one lies in the same cell, each color there is asked by itself.
  const own = new Map<number, string>();
  inks.forEach((ink, n) => {
    const cell = (ink[0] >> 2) << 12 | (ink[1] >> 2) << 6 | ink[2] >> 2, name = ink.slice(0, 3).join(), other = own.get(cell);
    if (other === undefined) { own.set(cell, name); nearest[cell] = n; } else if (other !== name) nearest[cell] = -1;
  });
  for (let at = 0; at < out.length; at += 4) {
    if (!out[at + 3]) continue;
    const r = out[at]!, g = out[at + 1]!, b = out[at + 2]!, found = nearest[(r >> 2) << 12 | (g >> 2) << 6 | b >> 2]!, ink = inks[found < 0 ? nearestTo(r, g, b) : found]!;
    out[at] = ink[0]; out[at + 1] = ink[1]; out[at + 2] = ink[2];
  }
  return { width, height, left, top, data: out };
}

/** The editor's stipple counts its cells along the long side in units of this many and takes this density and so many passes by itself; a dot reaches so far from its middle, in shares of a cell. */
const CELL_UNIT = 1565, OWN_DENSITY = 0.05, OWN_PASSES = 6, DOT = 0.36;
interface Stippled { readonly dots?: number; readonly seed?: number; readonly ink?: unknown; readonly paper?: unknown }
/** The picture as dots of one size in `ink` on a sheet of `paper`, denser where it is darker: about `dots` of them, the same picture for the same `seed`, and `paper` 'transparent' leaves only the dots. */
function stipple(picture: Picture, how?: Stippled): Picture {
  const form = 'stipple(picture, {dots, seed, ink, paper})', { dots, ink = '#111111', paper = '#ffffff', seed = 1 } = optionsIn(how, form), { data, height, left, top, width } = checkedPicture(picture), shades = shadesBetween(anyColor(ink, 'ink'), anyColor(paper, 'paper', true));
  inRange(seed, 0, 4_294_967_295, 'stipple(picture, {seed})', 'It is a whole number: another one gives another picture.');
  if (dots !== undefined) inRange(dots, 1, 2_000_000, 'stipple(picture, {dots})', 'It is about how many dots there are.');
  if (width < 2 || height < 2) throw new Error('stipple needs a picture of 2 by 2 pixels or more.');
  const long = Math.max(width, height), hop = Math.max(1, Math.floor(Math.sqrt(width * height / 40_000)));
  let dark = 0, count = 0;
  for (let y = hop >> 1; y < height; y += hop) for (let x = hop >> 1, at = (y * width + x) * 4; x < width; x += hop, at += hop * 4) { dark += (255 - lightOf(data[at]!, data[at + 1]!, data[at + 2]!)) * data[at + 3]! / 65_025; count += 1; }
  // So many cells that about `dots` of them hold a dot: the darker the picture, the more of them do.
  const cell = dots === undefined ? long / CELL_UNIT / Math.sqrt(OWN_DENSITY) : Math.max(1, Math.sqrt(width * height * Math.max(0.02, dark / count) / dots));
  const made = stippleDots({ width, height, data }, { density: (long / CELL_UNIT / cell) ** 2, iterations: OWN_PASSES, dotRadius: Math.max(0.5, cell * DOT), seed }).data, out = new Uint8ClampedArray(data.length);
  for (let at = 0; at < out.length; at += 4) { const shade = Math.round((255 - made[at]!) * data[at + 3]! / 255) * 4; out[at] = shades[shade]!; out[at + 1] = shades[shade + 1]!; out[at + 2] = shades[shade + 2]!; out[at + 3] = shades[shade + 3]!; }
  return { width, height, left, top, data: out };
}

export const LOOKS = { reflection, contactShadow, longShadow, roundCorners, circleCrop, frame, displace, ripple, flutedGlass, tiltShift, motion, sketch, emboss, burn, lightLeak, glitch, threeColors, stipple } as const;
export const LOOKS_ALSO = {
  mirrorBelow: 'reflection', reflect: 'reflection', groundShadow: 'contactShadow', castShadow: 'contactShadow', rounded: 'roundCorners', roundCrop: 'circleCrop', addBorder: 'frame', polaroid: 'frame',
  remap: 'displace', distort: 'displace', wave: 'ripple', ribbedGlass: 'flutedGlass', reeded: 'flutedGlass', miniature: 'tiltShift', motionBlur: 'motion', pencilSketch: 'sketch', lineArt: 'sketch', relief: 'emboss',
  engrave: 'burn', brand: 'burn', rgbShift: 'glitch', palettize: 'threeColors', limitColors: 'threeColors', riso: 'threeColors', dither: 'stipple',
} as const satisfies Readonly<Record<string, keyof typeof LOOKS>>;
