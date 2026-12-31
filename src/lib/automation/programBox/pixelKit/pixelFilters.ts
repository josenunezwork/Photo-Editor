/**
 * FILTERS of the deep floor: what changes the look of a whole picture, softer, crisper, lighter, in grays, with grain. A picture that is given
 * is never written; a new one comes back. What the drawn and the effect families read the same way stands here as well: a color, the options
 * of a call, a picture or mask, and the soft mean that a blur, a glow and a shadow are made of.
 */
import { isRecord } from '@/lib/guards';
import { adjustedBy } from '@/lib/automation/programBox/kit/adjusted';
import { changedColors } from '@/lib/automation/programBox/kit/byColor';
import { asCover } from '@/lib/automation/programBox/kit/grids';
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { fixLight } from '@/lib/automation/programBox/kit/ownPlaces';
import { checkedPicture, inRange, readColor, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { grainAt } from '@/lib/automation/programBox/kit/shownLight';

type Bytes = Uint8ClampedArray<ArrayBuffer>;
/** A color as it goes in: '#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] in bytes, and 'transparent' where clear makes sense. */
export type Paint = string | readonly number[];
export type PaintBytes = readonly [red: number, green: number, blue: number, cover: number];
/** A cover of 0 to 255 for each pixel, as code of a program's own hands one over. */
export interface CoverGrid { readonly width: number; readonly height: number; readonly data: Uint8Array }

const COLOR_FORMS = "'#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] with numbers from 0 to 255";
const isByte = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 255;
const isList = (value: unknown): value is ArrayLike<unknown> => Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));

/** A color in each form the floor takes, as four bytes; `'transparent'` only where clear makes sense. */
export function readPaint(color: unknown, name: string, canBeClear = false): PaintBytes {
  if (color === 'transparent' && canBeClear) return [0, 0, 0, 0];
  if (color === 'transparent') throw new Error(`${name} cannot be 'transparent', for nothing would be painted. Write a color as ${COLOR_FORMS}.`);
  if (typeof color === 'string') {
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/iu.exec(color), long = short ? `#${short[1]!}${short[1]!}${short[2]!}${short[2]!}${short[3]!}${short[3]!}` : color;
    if (/^#[0-9a-f]{6}$/iu.test(long)) return [...readColor(long), 255];
  }
  if (isList(color) && (color.length === 3 || color.length === 4)) { const r = color[0], g = color[1], b = color[2], a = color.length === 4 ? color[3] : 255; if (isByte(r) && isByte(g) && isByte(b) && isByte(a)) return [r, g, b, a]; }
  throw new Error(`${name} is no color here: ${typeof color === 'string' ? `"${color.slice(0, 40)}"` : String(color).slice(0, 40)}. Write it as ${COLOR_FORMS}${canBeClear ? ", or 'transparent'" : ''}.`);
}

/** A thing traced pixel by pixel through a large photo has fewer. */
const MOST_POINTS = 20_000;
/** An outline with more points than an outline has is a mistake, and would take the program's time. */
export function checkPoints(points: readonly unknown[], call: string): void {
  if (points.length > MOST_POINTS) throw new Error(`${call}: this outline has ${points.length.toString()} points, and it takes ${MOST_POINTS.toString()} at most. Take some of them: points.filter((_, n) => n % ${Math.ceil(points.length / MOST_POINTS).toString()} === 0).`);
}
/** The options of a call, also of one that has none. What nobody knows is refused with what there is, never left out. `told`: the names that the refusal tells, where others are taken too. */
export function readHow(how: unknown, names: readonly string[], call: string, told = names): Readonly<Record<string, unknown>> {
  if (how === undefined || how === null) return {};
  const taken = told.length ? `{${told.join(', ')}}` : 'no options';
  if (!isRecord(how) || how instanceof Mask || 'data' in how) throw new Error(`${call} takes ${names.length ? `its options as ${taken}` : taken}, not ${isRecord(how) ? 'a picture or a mask' : Array.isArray(how) ? 'a list' : String(how)}.`);
  const odd = Object.keys(how).find((name) => !names.includes(name));
  if (odd !== undefined) throw new Error(`${call} knows no ${odd}: it takes ${taken}.`);
  return how;
}

/** The one number of a call, which may stand by itself or under its name among the options. */
export function readNumberAndHow(first: unknown, second: unknown, name: string, names: readonly string[], call: string): { readonly first: unknown; readonly how: Readonly<Record<string, unknown>> } {
  if (!isRecord(first) || second !== undefined) return { first, how: readHow(second, names, call) };
  const { [name]: own, ...how } = readHow(first, [name, ...names], call);
  return { first: own, how };
}

/** A picture with pixels in it; what is none is refused in the kit's own words. */
export function takePicture(value: unknown, call: string): Picture {
  const picture = checkedPicture(value as Picture);
  if (!picture.data.length) throw new Error(`This picture is empty: ${call} has nothing to work on.`);
  return picture;
}

const photoOf = (mask: Mask): Picture => mask.picture;
const placeOf = (value: number | undefined): number => (Number.isFinite(value) ? value! : 0);
/** What is painted, 0 to 255 for each pixel, and where it lies: of a mask or a grid its own numbers, of a picture how much each pixel covers. */
export interface PaintedCover { readonly width: number; readonly height: number; readonly left: number; readonly top: number; readonly cover: Uint8Array; readonly mask: Mask | null; readonly isGrid: boolean }
export function takeCover(value: unknown, call: string): PaintedCover {
  if (value instanceof Mask) { const photo = photoOf(value); return { width: value.width, height: value.height, left: placeOf(photo.left), top: placeOf(photo.top), cover: value.data, mask: value, isGrid: false }; }
  const grid = asCover(value);
  if (grid) return { width: grid.width, height: grid.height, left: 0, top: 0, cover: grid.data, mask: null, isGrid: true };
  const { data, height, left, top, width } = takePicture(value, call), cover = new Uint8Array(width * height);
  for (let p = 0, at = 3; p < cover.length; p += 1, at += 4) cover[p] = data[at]!;
  return { width, height, left, top, cover, mask: null, isGrid: false };
}

/** How light a color is, 0 to 255, as the kit's `measure` weighs it. */
export const byteLight = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export type Tables = readonly [red: Uint8Array, green: Uint8Array, blue: Uint8Array];
/** Each channel through its table of 256 bytes; the cover stays. */
export function byTables(picture: Picture, [red, green, blue]: Tables): Picture {
  const { data } = picture, out = new Uint8ClampedArray(data.length);
  for (let at = 0; at < data.length; at += 4) { out[at] = red[data[at]!]!; out[at + 1] = green[data[at + 1]!]!; out[at + 2] = blue[data[at + 2]!]!; out[at + 3] = data[at + 3]!; }
  return { ...picture, data: out };
}
const oneTable = (curve: (share: number) => number): Tables => { const table = Uint8Array.from({ length: 256 }, (_, value) => Math.round(255 * Math.min(1, Math.max(0, curve(value / 255))))); return [table, table, table]; };

// ── The soft mean ──

/** One mean over `reach` pixels to each side and a share `end` of the next one: three of them in a row come as near to a Gaussian bell as the eye can tell, at the same cost for every radius. */
export interface Mean { readonly reach: number; readonly end: number; readonly each: number }
export function meansFor(sigma: number, passes = 3): readonly Mean[] {
  const spread = sigma * sigma / passes, reach = Math.floor((Math.sqrt(12 * spread + 1) - 1) / 2), end = (2 * reach + 1) * (reach * (reach + 1) - 3 * spread) / (6 * (spread - (reach + 1) ** 2));
  return Array.from({ length: passes }, () => ({ reach, end, each: 1 / (2 * reach + 1 + 2 * end) }));
}
/** A plain mean over a square of `reach` pixels to each side. */
const squareOf = (reach: number): readonly Mean[] => [{ reach, end: 0, each: 1 / (2 * reach + 1) }];

/** Which pixel of a row of `many` stands at a place past its end, where the row goes on mirrored. */
const mirrored = (at: number, many: number): number => { const place = ((at % (many * 2)) + many * 2) % (many * 2); return place < many ? place : many * 2 - 1 - place; };

/** Writes row `y` of what is to be softened into `line`, from `from` on. */
export type RowToSoften = (y: number, line: Float32Array, from: number) => void;
/**
 * Softens planes of one size: along the rows first, each in a line of its own, then down all columns side by side. Past an edge the picture goes on
 * mirrored, for each pass anew: what is softened evenly stays its own mirror image there, so that is as good as a mirrored margin that is cut off again. `into` may be the plane that `load` reads, for it is read to its end before it is written.
 */
export function softener(width: number, height: number): (load: RowToSoften, means: readonly Mean[], into: Float32Array) => Float32Array {
  const work = new Float32Array(width * height), sums = new Float64Array(width);
  return (load, means, into) => {
    const room = Math.max(...means.map(({ reach }) => reach)) + 1, last = means.length - 1;
    let one = new Float32Array(width + room * 2), two = new Float32Array(width + room * 2), from = means.length % 2 ? work : into, to = means.length % 2 ? into : work;
    for (let y = 0; y < height; y += 1) {
      load(y, one, room);
      for (let n = 0; n <= last; n += 1) {
        const { each, end, reach } = means[n]!, out = n === last ? from : two, shift = n === last ? y * width - room : 0;
        for (let k = 0; k <= reach; k += 1) { one[room - 1 - k] = one[room + mirrored(k, width)]!; one[room + width + k] = one[room + mirrored(width + k, width)]!; }
        let sum = 0;
        for (let x = room - reach; x <= room + reach; x += 1) sum += one[x]!;
        if (end) for (let x = room; x < room + width; x += 1) { const head = one[x + reach + 1]!; out[x + shift] = (sum + end * (head + one[x - reach - 1]!)) * each; sum += head - one[x - reach]!; }
        else for (let x = room; x < room + width; x += 1) { out[x + shift] = sum * each; sum += one[x + reach + 1]! - one[x - reach]!; }
        [one, two] = [two, one];
      }
    }
    for (const { each, end, reach } of means) {
      sums.fill(0);
      for (let k = -reach; k <= reach; k += 1) for (let x = 0, row = mirrored(k, height) * width; x < width; x += 1) sums[x] = sums[x]! + from[row + x]!;
      for (let y = 0; y < height; y += 1) {
        const head = mirrored(y + reach + 1, height) * width, tail = mirrored(y - reach - 1, height) * width, gone = mirrored(y - reach, height) * width, row = y * width;
        if (end) for (let x = 0; x < width; x += 1) { const next = from[head + x]!; to[row + x] = (sums[x]! + end * (next + from[tail + x]!)) * each; sums[x] = sums[x]! + next - from[gone + x]!; }
        else for (let x = 0; x < width; x += 1) { to[row + x] = sums[x]! * each; sums[x] = sums[x]! + from[head + x]! - from[gone + x]!; }
      }
      [from, to] = [to, from];
    }
    return into;
  };
}

/** What is softened by so many pixels of a smaller copy has nothing fine left in it: it is worked out on that copy and laid out again, at a fraction of the time. No copy is smaller than one pixel for so many of the plane. */
const SOFT_ENOUGH = 2, SMALLEST = 16;
/**
 * Softens planes of one size by `sigma` pixels, as a Gaussian blur does. A plane that came back is written anew by the next call unless that
 * call is given another one as `into`.
 */
export function softerOf(width: number, height: number, sigma: number): (load: RowToSoften, into?: Float32Array) => Float32Array {
  let by = 1;
  while (by < SMALLEST && sigma / (by * 2) >= SOFT_ENOUGH) by *= 2;
  const own = new Float32Array(width * height);
  if (by === 1) { const soften = softener(width, height), means = meansFor(sigma); return (load, into = own) => soften(load, means, into); }
  // A pixel of the copy is the mean of a square, and laying out runs evenly from one to the next: both soften too, and the copy is softened by what is left.
  const rest = Math.sqrt(sigma * sigma - (by * by - 1) / 12 - by * by / 6) / by, means = meansFor(rest), beyond = Math.ceil(rest * 3);
  // Where the copy's pixels do not come out even with an edge, the plane goes on past it, mirrored, as far as the bell reaches.
  const cells = (side: number): number => Math.ceil(side / by) + (side % by ? beyond : 0), across = cells(width), down = cells(height), soften = softener(across, down);
  const line = new Float32Array(width), small = new Float32Array(across * down), mixed = new Float32Array(across + 1), left = new Int32Array(width), share = new Float32Array(width);
  for (let x = 0; x < width; x += 1) { const u = Math.min(across - 1, Math.max(0, (x + 0.5) / by - 0.5)); left[x] = Math.floor(u); share[x] = u - Math.floor(u); }
  return (load, into = own) => {
    soften((v, to, from) => {
      to.fill(0, from, from + across);
      for (let y = v * by; y < (v + 1) * by; y += 1) {
        load(mirrored(y, height), line, 0);
        for (let i = 0, x = 0; i < across; i += 1) { let sum = 0; for (const stop = x + by; x < stop; x += 1) sum += line[x < width ? x : mirrored(x, width)]!; to[from + i] = to[from + i]! + sum; }
      }
      for (let i = 0; i < across; i += 1) to[from + i] = to[from + i]! / (by * by);
    }, means, small);
    for (let y = 0; y < height; y += 1) {
      const v = Math.min(down - 1, Math.max(0, (y + 0.5) / by - 0.5)), upper = Math.floor(v) * across, lower = Math.min(down - 1, Math.floor(v) + 1) * across, part = v - Math.floor(v);
      for (let i = 0; i < across; i += 1) mixed[i] = small[upper + i]! + (small[lower + i]! - small[upper + i]!) * part;
      mixed[across] = mixed[across - 1]!;
      for (let x = 0, to = y * width; x < width; x += 1, to += 1) { const i = left[x]!; into[to] = mixed[i]! + (mixed[i + 1]! - mixed[i]!) * share[x]!; }
    }
    return into;
  };
}

const isSolid = (data: Bytes): boolean => { for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return false; return true; };
const channelOf = (data: Bytes, width: number, c: number): RowToSoften => (y, line, from) => { for (let x = 0, at = y * width * 4 + c; x < width; x += 1, at += 4) line[from + x] = data[at]!; };
/** A channel times its cover: a clear pixel has no color to give to its neighbors. */
const coveredOf = (data: Bytes, width: number, c: number): RowToSoften => (y, line, from) => { for (let x = 0, at = y * width * 4; x < width; x += 1, at += 4) line[from + x] = data[at + c]! * data[at + 3]!; };
const planeOf = (plane: Uint8Array | Float32Array, width: number): RowToSoften => (y, line, from) => { line.set(plane.subarray(y * width, (y + 1) * width), from); };

/** A cover of bytes, softened by `sigma` pixels: with its fractions, as a glow or a shadow goes on reckoning with it. */
export const softCover = (cover: Uint8Array, width: number, height: number, sigma: number): Float32Array => softerOf(width, height, sigma)(planeOf(cover, width));
function softBytes(data: Bytes, width: number, height: number, sigma: number): Bytes {
  const out = new Uint8ClampedArray(data.length), soften = softerOf(width, height, sigma), cover = isSolid(data) ? null : soften(channelOf(data, width, 3), new Float32Array(width * height));
  for (let c = 0; c < 3; c += 1) {
    const plane = soften(cover ? coveredOf(data, width, c) : channelOf(data, width, c));
    if (cover) { for (let p = 0, at = c; p < plane.length; p += 1, at += 4) if (cover[p]! >= 0.5) out[at] = (plane[p]! / cover[p]! + 0.5) | 0; } else for (let p = 0, at = c; p < plane.length; p += 1, at += 4) out[at] = (plane[p]! + 0.5) | 0;
  }
  if (cover) for (let p = 0, at = 3; p < cover.length; p += 1, at += 4) out[at] = (cover[p]! + 0.5) | 0; else for (let at = 3; at < out.length; at += 4) out[at] = 255;
  return out;
}

const BLUR = 'blur(picture, 8)';
/** A picture or a mask evenly softer, as a Gaussian blur of `by` pixels; a mask comes back as a mask. */
function blur(picture: Picture, by: number | { readonly by: number }): Picture;
function blur(mask: Mask, by: number | { readonly by: number }): Mask;
function blur(grid: CoverGrid, by: number | { readonly by: number }): CoverGrid;
function blur(given: Picture | Mask | CoverGrid, by: number | { readonly by: number }, how?: undefined): Picture | Mask | CoverGrid {
  const { first } = readNumberAndHow(by, how, 'by', [], BLUR), sigma = inRange(first, 0, 1000, 'blur(picture, by)', 'It is a radius in pixels: 2 takes the grain off, 8 is clearly soft, 40 leaves only shapes.');
  if (given instanceof Mask || asCover(given)) {
    const { cover, height, isGrid, mask, width } = takeCover(given, BLUR), data = cover.slice(), soft = sigma > 0 ? softCover(cover, width, height, sigma) : cover;
    for (let p = 0; p < data.length; p += 1) data[p] = soft[p]! + 0.5;
    return isGrid || !mask ? { width, height, data } : new Mask(photoOf(mask), data);
  }
  const picture = takePicture(given, BLUR);
  return { ...picture, data: sigma > 0 ? softBytes(picture.data, picture.width, picture.height, sigma) : picture.data.slice() };
}

/** Up to here no pixel gets lighter or darker than its lightest and darkest neighbor, so no halo stands beside an edge; one above it, an edge runs over as far as an unsharp mask lets it. */
const NO_HALO = 0.5;
/** How light each pixel of a row is, with one of room at both ends: once to find the least in, once the most. */
type Ends = readonly [least: Float32Array, most: Float32Array];
const SHARPEN = 'sharpen(picture, 0.5, {radius: 1.5})';
/** A picture with crisper edges: `by` 0.5 is clearly crisp and leaves no halo, above it edges begin to run over; `radius` is how fine the detail is, in pixels. */
function sharpen(given: Picture, by: number | { readonly by?: number; readonly radius?: number } = 0.5, how?: { readonly radius?: number }): Picture {
  const { first = 0.5, how: { radius = 1.5 } } = readNumberAndHow(by, how, 'by', ['radius'], SHARPEN), picture = takePicture(given, SHARPEN), { data, height, width } = picture;
  const much = inRange(first, 0, 3, 'sharpen(picture, by)', '0.5 is clearly crisp without halos, 1 is strong.') * 2, loose = Math.min(1, Math.max(0, much / 2 - NO_HALO)), fine = inRange(radius, 0.3, 50, 'radius', 'It is in pixels: 1 to 2 for a photo, more for a large soft one.');
  const out = new Uint8ClampedArray(data);
  if (much === 0) return { ...picture, data: out };
  const soften = softerOf(width, height, fine), hasClear = !isSolid(data);
  const light: RowToSoften = (y, line, from) => { for (let x = 0, at = y * width * 4; x < width; x += 1, at += 4) line[from + x] = byteLight(data[at]!, data[at + 1]!, data[at + 2]!) * (hasClear ? data[at + 3]! : 1); };
  const soft = soften(light, new Float32Array(width * height)), cover = hasClear ? soften(channelOf(data, width, 3)) : null;
  // A clear pixel is neither the least nor the most of its neighbors: it stands as endlessly light in the one row and as endlessly dark in the other. Where nothing is clear, one row is both.
  const rows = [0, 1, 2].map((): Ends => { const least = new Float32Array(width + 2); return [least, hasClear ? new Float32Array(width + 2) : least]; });
  const read = (y: number): Ends => {
    const [least, most] = rows[y % 3]!;
    if (hasClear) for (let x = 1, at = y * width * 4; x <= width; x += 1, at += 4) { const is = data[at + 3]! > 0, own = byteLight(data[at]!, data[at + 1]!, data[at + 2]!); least[x] = is ? own : Infinity; most[x] = is ? own : -Infinity; }
    else for (let x = 1, at = y * width * 4; x <= width; x += 1, at += 4) least[x] = byteLight(data[at]!, data[at + 1]!, data[at + 2]!);
    least[0] = least[1]!; least[width + 1] = least[width]!; most[0] = most[1]!; most[width + 1] = most[width]!;
    return rows[y % 3]!;
  };
  let own = read(0), above = own, below = height > 1 ? read(1) : own;
  for (let y = 0, p = 0; y < height; y += 1) {
    const [leastAbove, mostAbove] = above, [leastOwn, mostOwn] = own, [leastBelow, mostBelow] = below;
    for (let x = 1, at = p * 4; x <= width; x += 1, p += 1, at += 4) {
      if (!data[at + 3]) continue;
      const was = leastOwn[x]!, aimed = was + much * (was - (cover ? soft[p]! / cover[p]! : soft[p]!));
      const least = Math.min(was, Math.min(Math.min(leastOwn[x - 1]!, leastOwn[x + 1]!), Math.min(leastAbove[x]!, leastBelow[x]!))), most = Math.max(was, Math.max(Math.max(mostOwn[x - 1]!, mostOwn[x + 1]!), Math.max(mostAbove[x]!, mostBelow[x]!)));
      const held = Math.min(most, Math.max(least, aimed)), more = held + loose * (aimed - held) - was;
      out[at] = data[at]! + more; out[at + 1] = data[at + 1]! + more; out[at + 2] = data[at + 2]! + more;
    }
    above = own; own = below; below = y + 2 < height ? read(y + 2) : own;
  }
  return { ...picture, data: out };
}

// ── The sliders ──

/** At 1 the middle tones are so many times as steep, and the ends as many times flatter; black and white stay where they are. */
const STEEPEST = 3;
/** Skin lies about so far on the way from red to yellow; a hue right there takes so much less of new color, and one nearer to red or to yellow more again. */
const SKIN = 0.42, SKIN_HELD = 0.5;
/** At 1 the deepest tones get so many times their light, and the lightest are left so many times as far from white; and so fast that fades toward the middle. */
const MOST_OPENED = 2, TOWARD_MIDDLE = 4;

function withContrast(picture: Picture, by: number): Picture {
  const steep = STEEPEST ** by, half = (share: number): number => share / (steep - 2 * share * (steep - 1));
  return byTables(picture, oneTable((share) => (share < 0.5 ? half(share) : 1 - half(1 - share))));
}
/** Around its own light, so that none gets lighter or darker; a color gives up some of the change before one of its channels would run out. */
function withSaturation(picture: Picture, by: number): Picture {
  return { ...picture, data: changedColors(picture.data, (r, g, b, into) => {
    const light = byteLight(r, g, b), most = Math.max(r, g, b), least = Math.min(r, g, b);
    let times = 1 + by;
    if (by > 0 && most > least) {
      const skin = r === most && b === least ? Math.max(0, 1 - Math.abs((g - b) / (r - b) - SKIN) / SKIN) : 0;
      times = Math.min(1 + by * (1 - (most - least) / most) * (1 - SKIN_HELD * skin), (255 - light) / (most - light), light / (light - least));
    }
    into[0] = light + (r - light) * times; into[1] = light + (g - light) * times; into[2] = light + (b - light) * times;
  }) };
}
/** By its strongest channel, so that none is pushed past white and a color keeps its hue and its strength. */
function withShadows(picture: Picture, by: number): Picture {
  return { ...picture, data: changedColors(picture.data, (r, g, b, into) => {
    const most = Math.max(r, g, b), times = Math.min(MOST_OPENED ** (by * (1 - byteLight(r, g, b) / 255) ** TOWARD_MIDDLE), most ? 255 / most : 1);
    into[0] = r * times; into[1] = g * times; into[2] = b * times;
  }) };
}
/** Lighter runs out softly into white; darker keeps the hue. */
function withHighlights(picture: Picture, by: number): Picture {
  return { ...picture, data: changedColors(picture.data, (r, g, b, into) => {
    const light = byteLight(r, g, b) / 255, left = MOST_OPENED ** (-by * light ** TOWARD_MIDDLE), times = by > 0 || light <= 0 ? 1 : (1 - (1 - light) * left) / light;
    if (by > 0) { into[0] = 255 - (255 - r) * left; into[1] = 255 - (255 - g) * left; into[2] = 255 - (255 - b) * left; } else { into[0] = r * times; into[1] = g * times; into[2] = b * times; }
  }) };
}
/** The sliders in the order they are worked off. `light` and `warmth` are the kit's own, the same code as the step `light` of a line. */
const SLIDERS = {
  light: { slide: (picture: Picture, by: number): Picture => fixLight(picture, { by }), say: '0.3 is a little lighter, 0.6 clearly, -0.3 a little darker.' },
  contrast: { slide: withContrast, say: '0.3 is a little more contrast, -0.3 a little flatter.' },
  saturation: { slide: withSaturation, say: '0.3 is a little more color, -1 leaves only grays.' },
  warmth: { slide: (picture: Picture, by: number): Picture => fixLight(picture, { warmer: by }), say: '0.3 is a touch warmer, -0.3 a touch cooler.' },
  shadows: { slide: withShadows, say: '0.4 opens the dark tones, -0.4 deepens them.' },
  highlights: { slide: withHighlights, say: '-0.4 brings the light tones back, 0.4 lifts them.' },
} as const;
type Slider = keyof typeof SLIDERS;
const SLIDER_NAMES = Object.keys(SLIDERS) as readonly Slider[];
/** Other words for a slider, as its own function and their second names have them. */
const SLIDER_ALSO: Readonly<Record<string, Slider>> = { brightness: 'light', exposure: 'light', vibrance: 'saturation', temperature: 'warmth' };
const ADJUST = 'adjust(picture, {light: 0.2, contrast: 0.1})';
const slid = (picture: Picture, name: Slider, by: unknown, called: string): Picture => { const { say, slide } = SLIDERS[name], much = inRange(by, -1, 1, called, `It is a slider from -1 to 1, and 0 changes nothing: ${say}`); return much === 0 ? { ...picture, data: picture.data.slice() } : slide(picture, much); };
/** One slider by itself, under the name of its own function. */
const alone = (name: Slider, called: string) => (given: Picture, by: number | { readonly by: number }, how?: undefined): Picture => slid(takePicture(given, `${called}(picture, 0.2)`), name, readNumberAndHow(by, how, 'by', [], `${called}(picture, 0.2)`).first, `${called}(picture, by)`);

export type Sliders = { readonly [name in Slider]?: number };
/** A picture with the sliders of a photo app, each from -1 to 1 and 0 for no change: `light`, `contrast`, `saturation`, `warmth`, `shadows`, `highlights`, worked off in this order; nothing burns out, and skin and white hold. */
function adjust(given: Picture, how: Sliders): Picture {
  const asked = readHow(how, [...SLIDER_NAMES, ...Object.keys(SLIDER_ALSO)], ADJUST, SLIDER_NAMES), set = new Map<Slider, unknown>(), picture = takePicture(given, ADJUST);
  for (const [name, value] of Object.entries(asked)) {
    const slider = SLIDER_ALSO[name] ?? (name as Slider);
    if (set.has(slider)) throw new Error(`${ADJUST}: ${name} is the slider ${slider}, which is given twice. Leave one out.`);
    set.set(slider, value);
  }
  let now = picture;
  for (const name of SLIDER_NAMES) if (set.get(name) !== undefined) now = slid(now, name, set.get(name), name);
  return now === picture ? { ...picture, data: picture.data.slice() } : now;
}
/** A picture lighter or darker, -1 to 1: `adjust` with `light` alone. */
const brightness = alone('light', 'brightness');
/** A picture with more or less contrast, -1 to 1: `adjust` with `contrast` alone. */
const contrast = alone('contrast', 'contrast');
/** A picture with stronger or paler colors, -1 to 1, and -1 leaves grays: `adjust` with `saturation` alone. */
const saturation = alone('saturation', 'saturation');
/** A picture in warmer or cooler light, -1 to 1: `adjust` with `warmth` alone. */
const warmth = alone('warmth', 'warmth');

// ── Tones ──

/** As Photoshop's Levels reckon it, the same for red, green and blue. */
function levelled(picture: Picture, black: number, white: number, gamma: number): Picture {
  return byTables(picture, adjustedBy({ type: 'levels', rgb: { shadowInput: black, highlightInput: white, shadowOutput: 0, highlightOutput: 255, midtoneInput: gamma } })!);
}
const toneOf = (value: unknown, name: string, inBytes = false): number => { const tone = inRange(value, 0, 255, name, 'It is a share from 0 to 1; a number above 1 is read as a byte, up to 255.'); return tone > 1 || (inBytes && tone === 1) ? tone : tone * 255; };
const LEVELS = 'levels(picture, {black: 0.05, white: 0.95, gamma: 1})';
/** A picture with new black and white points and a new middle: what is as dark as `black` gets black, what is as light as `white` gets white, shares from 0 to 1 (above 1 they are bytes), and `gamma` above 1 lightens the middle. */
function levels(given: Picture, how?: { readonly black?: number; readonly white?: number; readonly gamma?: number }): Picture {
  const { black = 0, gamma = 1, white = 1 } = readHow(how, ['black', 'white', 'gamma'], LEVELS), from = toneOf(black, 'black', typeof white === 'number' && white > 1), to = toneOf(white, 'white');
  if (to <= from) throw new Error(`${LEVELS}: white must lie above black, and here black is ${String(black)} and white ${String(white)}. Give both as shares from 0 to 1, or both as bytes.`);
  return levelled(takePicture(given, LEVELS), from, to, inRange(gamma, 0.1, 10, 'gamma', '1 leaves the middle where it is, 1.5 lightens it, 0.7 darkens it.'));
}
const AUTO_LEVELS = 'autoLevels(picture, {clip: 0.005})';
/** A picture pulled out to its full range: the darkest `clip` share of its pixels gets black and the lightest gets white, the colors between keep their order. */
function autoLevels(given: Picture, how?: { readonly clip?: number }): Picture {
  const { clip = 0.005 } = readHow(how, ['clip'], AUTO_LEVELS), share = inRange(clip, 0, 0.3, 'clip', 'It is the share of the pixels that may get wholly black, and as many wholly white: 0.005 is usual.');
  const picture = takePicture(given, AUTO_LEVELS), { data } = picture, counts = new Uint32Array(256);
  let many = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]) { counts[(byteLight(data[at]!, data[at + 1]!, data[at + 2]!) + 0.5) | 0]! += 1; many += 1; }
  if (!many) throw new Error(`This picture is clear all over: ${AUTO_LEVELS} has nothing to work on.`);
  let black = 0, white = 255;
  for (let below = counts[0]!; below <= many * share; below += counts[black]!) black += 1;
  for (let above = counts[255]!; above <= many * share; above += counts[white]!) white -= 1;
  if (white <= black) throw new Error(`${AUTO_LEVELS}: this picture is of one lightness, ${black.toString()} of 255, so nothing can be pulled apart. levels(picture, {black, white}) sets both ends by hand.`);
  return levelled(picture, black, white, 1);
}
const CURVES = 'curves(picture, [[0.25, 0.2], [0.75, 0.85]])';
const isPair = (value: unknown): value is readonly [number, number] => Array.isArray(value) && value.length === 2 && value.every((one) => typeof one === 'number');
/** A picture with its tones along a smooth line through `points`, each `[in, out]` from 0 to 1; where none is given the line begins at [0, 0] and ends at [1, 1]. */
function curves(given: Picture, points: readonly (readonly [number, number])[], how?: undefined): Picture {
  readHow(how, [], CURVES);
  if (!Array.isArray(points) || !points.length || !points.every(isPair)) throw new Error(`${CURVES} needs a list of points [in, out], each a share from 0 to 1.`);
  const most = points.some(([input, output]) => input > 1 || output > 1) ? 255 : 1, all = points.map(([input, output]) => ({ input: inRange(input, 0, most, 'in', 'A point is [in, out], both from 0 to 1.') * 255 / most, output: inRange(output, 0, most, 'out', 'A point is [in, out], both from 0 to 1.') * 255 / most })).sort((one, other) => one.input - other.input);
  if (all.some(({ input }, n) => n > 0 && input === all[n - 1]!.input)) throw new Error(`${CURVES}: two points stand at the same \`in\`, so the line would have to jump. Give each \`in\` once.`);
  const line = [...(all[0]!.input > 0 ? [{ input: 0, output: 0 }] : []), ...all, ...(all.at(-1)!.input < 255 ? [{ input: 255, output: 255 }] : [])];
  return byTables(takePicture(given, CURVES), adjustedBy({ type: 'curves', rgb: line })!);
}
/** The same picture in grays, each as light as its color was; what was clear stays clear. */
function grayscale(given: Picture, how?: undefined): Picture {
  const picture = takePicture(given, 'grayscale(picture)');
  readHow(how, [], 'grayscale(picture)');
  return { ...picture, data: changedColors(picture.data, (r, g, b, into) => { into[0] = into[1] = into[2] = byteLight(r, g, b); }) };
}
/** A mask of how light each pixel of a picture is, 0 for black to 255 for white; what is clear counts as dark. */
function luminance(given: Picture, how?: undefined): Mask {
  const picture = takePicture(given, 'luminance(picture)'), { data } = picture, out = new Uint8Array(picture.width * picture.height);
  readHow(how, [], 'luminance(picture)');
  for (let p = 0, at = 0; p < out.length; p += 1, at += 4) out[p] = byteLight(data[at]!, data[at + 1]!, data[at + 2]!) * data[at + 3]! / 255 + 0.5;
  return new Mask(picture, out);
}

// ── Grain ──

/** At 1 a change of so many steps of 255 from pixel to pixel is still taken for grain; and the square that is looked at reaches so far, and so much farther at 1. */
const GRAIN_STEPS = 24, LOOKED = 2, LOOKED_MORE = 2;
const DENOISE = 'denoise(picture, 0.5)';
/** A picture with its grain taken out and its edges kept: 0.2 is gentle, 0.5 usual, 1 leaves smooth planes. */
function denoise(given: Picture, by: number | { readonly by?: number } = 0.5, how?: undefined): Picture {
  const { first = 0.5 } = readNumberAndHow(by, how, 'by', [], DENOISE), much = inRange(first, 0, 1, 'denoise(picture, by)', '0.2 is gentle, 0.5 usual, 1 leaves smooth planes.'), picture = takePicture(given, DENOISE), { data, height, width } = picture;
  const out = new Uint8ClampedArray(data), many = width * height, square = squareOf(LOOKED + Math.round(LOOKED_MORE * much)), noise = 3 * (GRAIN_STEPS * much) ** 2;
  if (much === 0) return { ...picture, data: out };
  // How much the colors differ within the square around each pixel: the mean of their squares less the square of their means, each pixel counting by its cover, for a clear one has no color.
  const soften = softener(width, height), plane = new Float32Array(many), means = [0, 1, 2].map(() => new Uint16Array(many)), share = new Uint16Array(many), cover = isSolid(data) ? null : soften(channelOf(data, width, 3), square, new Float32Array(many));
  const own = soften((y, line, from) => { for (let x = 0, at = y * width * 4; x < width; x += 1, at += 4) line[from + x] = (data[at]! ** 2 + data[at + 1]! ** 2 + data[at + 2]! ** 2) * (cover ? data[at + 3]! : 1); }, square, new Float32Array(many));
  if (cover) for (let p = 0; p < many; p += 1) own[p] = cover[p] ? own[p]! / cover[p]! : 0;
  for (let c = 0; c < 3; c += 1) { soften((cover ? coveredOf : channelOf)(data, width, c), square, plane); const mean = means[c]!; for (let p = 0; p < many; p += 1) { const one = cover ? (cover[p] ? plane[p]! / cover[p]! : 0) : plane[p]!; own[p] = own[p]! - one * one; mean[p] = one * 256 + 0.5; } }
  // A square that differs no more than grain does becomes its mean; one with an edge in it keeps every pixel as it is.
  for (let p = 0; p < many; p += 1) { const spread = Math.max(0, own[p]!); own[p] = spread / (spread + noise); }
  // Each pixel lies in many squares, and takes the mean of what they say: so a square with an edge in it gives none of its mixed mean to the calm ones beside it.
  soften(planeOf(own, width), square, plane);
  for (let p = 0; p < many; p += 1) share[p] = Math.min(65_535, plane[p]! * 65_535 + 0.5);
  for (let c = 0; c < 3; c += 1) {
    const mean = means[c]!;
    soften((y, line, from) => { for (let x = 0, p = y * width; x < width; x += 1, p += 1) line[from + x] = mean[p]! * (1 - own[p]!) * (1 / 256); }, square, plane);
    for (let p = 0, at = c; p < many; p += 1, at += 4) out[at] = share[p]! / 65_535 * data[at]! + plane[p]!;
  }
  return { ...picture, data: out };
}
/**
 * Each pixel as the middle one of the square around it, color by color. How often each value stands in the square is counted, and the counts
 * move along the row with it; the middle follows them a step at a time. Past an edge the edge itself counts, and a clear pixel counts for nothing.
 */
function middleBytes(data: Bytes, width: number, height: number, reach: number): Bytes {
  const out = new Uint8ClampedArray(data), tall = reach * 2 + 1, rows = new Int32Array(tall), reds = new Uint16Array(256), greens = new Uint16Array(256), blues = new Uint16Array(256);
  for (let y = 0; y < height; y += 1) {
    for (let k = 0; k < tall; k += 1) rows[k] = Math.min(height - 1, Math.max(0, y + k - reach)) * width * 4;
    reds.fill(0); greens.fill(0); blues.fill(0);
    // `less`: how many in the square are below the middle one, which is right when that is no more than half of them and one step more would be.
    let many = 0, red = 128, green = 128, blue = 128, lessRed = 0, lessGreen = 0, lessBlue = 0;
    for (let x = -2 * reach; x < width; x += 1) {
      const come = Math.min(width - 1, Math.max(0, x + reach)) * 4, gone = x > 0 ? Math.max(0, x - 1 - reach) * 4 : -1;
      for (let k = 0; k < tall; k += 1) {
        const last = rows[k]! + gone, next = rows[k]! + come;
        if (gone >= 0 && data[last + 3]) { const r = data[last]!, g = data[last + 1]!, b = data[last + 2]!; reds[r] = reds[r]! - 1; greens[g] = greens[g]! - 1; blues[b] = blues[b]! - 1; lessRed += (r - red) >> 31; lessGreen += (g - green) >> 31; lessBlue += (b - blue) >> 31; many -= 1; }
        if (data[next + 3]) { const r = data[next]!, g = data[next + 1]!, b = data[next + 2]!; reds[r] = reds[r]! + 1; greens[g] = greens[g]! + 1; blues[b] = blues[b]! + 1; lessRed -= (r - red) >> 31; lessGreen -= (g - green) >> 31; lessBlue -= (b - blue) >> 31; many += 1; }
      }
      const at = (y * width + x) * 4, half = many >> 1;
      if (x < 0 || !data[at + 3]) continue;
      while (lessRed > half) { red -= 1; lessRed -= reds[red]!; }
      while (lessRed + reds[red]! <= half) { lessRed += reds[red]!; red += 1; }
      while (lessGreen > half) { green -= 1; lessGreen -= greens[green]!; }
      while (lessGreen + greens[green]! <= half) { lessGreen += greens[green]!; green += 1; }
      while (lessBlue > half) { blue -= 1; lessBlue -= blues[blue]!; }
      while (lessBlue + blues[blue]! <= half) { lessBlue += blues[blue]!; blue += 1; }
      out[at] = red; out[at + 1] = green; out[at + 2] = blue;
    }
  }
  return out;
}
const MEDIAN = 'medianBlur(picture, 2)';
/** A picture where each pixel is the middle one of all its neighbors within `by` pixels: specks and dust go, edges stay hard. */
function medianBlur(given: Picture, by: number | { readonly by: number }, how?: undefined): Picture {
  const { first } = readNumberAndHow(by, how, 'by', [], MEDIAN), reach = Math.round(inRange(first, 1, 50, 'medianBlur(picture, by)', 'It counts pixels to each side: 1 takes single specks, 3 small dust.')), picture = takePicture(given, MEDIAN);
  return { ...picture, data: middleBytes(picture.data, picture.width, picture.height, reach) };
}

/** At 1 the grain moves a middle tone by up to so many steps of 255. */
const MOST_GRAIN = 80;
const GRAIN = 'grain(picture, 0.3, {size: 1, seed: 1, color: false})';
/** A picture with film grain: `by` 0.1 is fine, 0.3 clear, 1 rough; `size` is the grain in pixels, the same `seed` gives the same grain, and `color: true` makes it of many colors; pure white and black stay clean. */
function grain(given: Picture, by: number | { readonly by?: number; readonly size?: number; readonly seed?: number; readonly color?: boolean } = 0.3, how?: { readonly size?: number; readonly seed?: number; readonly color?: boolean }): Picture {
  const { first = 0.3, how: { color = false, seed = 1, size = 1 } } = readNumberAndHow(by, how, 'by', ['size', 'seed', 'color'], GRAIN), picture = takePicture(given, GRAIN), { data, height, width } = picture;
  const much = inRange(first, 0, 1, 'grain(picture, by)', '0.1 is fine grain, 0.3 clear, 1 rough.') * MOST_GRAIN, coarse = inRange(size, 1, 64, 'size', 'It is the size of a grain in pixels: 1 is the finest.');
  if (typeof color !== 'boolean') throw new Error(`${GRAIN}: color is true for grain of many colors or false for gray grain, not ${String(color)}.`);
  if (!Number.isInteger(seed)) throw new Error(`${GRAIN}: seed is a whole number, not ${String(seed)}. The same seed gives the same grain.`);
  const out = new Uint8ClampedArray(data), salt = Math.imul(seed as number, 0x632be5ab), kinds = color ? 3 : 1, across = Math.ceil(width / coarse) + 1, down = Math.ceil(height / coarse) + 1;
  // Each tone takes as much grain as it has room for on both sides: none at black and at white.
  const strength = Float32Array.from({ length: 256 }, (_, light) => much * 4 * light * (255 - light) / 65_025 * (coarse > 1 ? 3 * coarse * coarse / (2 * coarse * coarse + 1) : 1));
  const dice = coarse > 1 ? new Float32Array(across * down * kinds) : null, line = new Float32Array(across * kinds);
  if (dice) for (let n = 0; n < dice.length; n += 1) dice[n] = grainAt((n + salt) | 0);
  for (let y = 0, at = 0; y < height; y += 1) {
    const v = y / coarse, j = Math.floor(v), t = v - j;
    if (dice) for (let n = 0, upper = j * across * kinds, lower = upper + across * kinds; n < line.length; n += 1) line[n] = dice[upper + n]! * (1 - t) + dice[lower + n]! * t;
    for (let x = 0; x < width; x += 1, at += 4) {
      if (!data[at + 3]) continue;
      const strong = strength[(byteLight(data[at]!, data[at + 1]!, data[at + 2]!) + 0.5) | 0]!;
      let red: number, green: number, blue: number;
      if (dice) { const u = x / coarse, i = Math.floor(u) * kinds, s = u - Math.floor(u), next = i + kinds; red = line[i]! + (line[next]! - line[i]!) * s; green = color ? line[i + 1]! + (line[next + 1]! - line[i + 1]!) * s : red; blue = color ? line[i + 2]! + (line[next + 2]! - line[i + 2]!) * s : red; }
      else { const n = (at >> 2) * kinds + salt; red = grainAt(n | 0); green = color ? grainAt((n + 1) | 0) : red; blue = color ? grainAt((n + 2) | 0) : red; }
      out[at] = data[at]! + red * strong; out[at + 1] = data[at + 1]! + green * strong; out[at + 2] = data[at + 2]! + blue * strong;
    }
  }
  return { ...picture, data: out };
}

export const FILTERS = { blur, sharpen, adjust, brightness, contrast, saturation, warmth, levels, autoLevels, curves, grayscale, luminance, denoise, medianBlur, grain } as const;
export const FILTERS_ALSO = {
  gaussianBlur: 'blur', smooth: 'blur', unsharpMask: 'sharpen', tone: 'adjust', exposure: 'brightness', vibrance: 'saturation', temperature: 'warmth', autoContrast: 'autoLevels', normalize: 'autoLevels',
  desaturate: 'grayscale', gray: 'grayscale', blackAndWhite: 'grayscale', luma: 'luminance', lightnessMap: 'luminance', toGray: 'luminance', reduceNoise: 'denoise', median: 'medianBlur', noise: 'grain', addNoise: 'grain', addGrain: 'grain',
} as const satisfies Readonly<Record<string, keyof typeof FILTERS>>;
