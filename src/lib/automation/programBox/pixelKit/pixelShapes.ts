/** The size and shape of a picture: another size, a part of it, its edges off, more room round it, mirrored, turned, moved in its place, and laid side by side. */
import { asCover } from '@/lib/automation/programBox/kit/grids';
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { blankPicture, checkedPicture, colorText, cut, inRange, readColor, resize as inNewSize, turn, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { OVER } from './pixelOver';

type Color = string | readonly number[];
type Bytes = Uint8Array | Uint8ClampedArray;
interface Cover { readonly width: number; readonly height: number; readonly data: Uint8Array }
interface Size { readonly width?: number | null; readonly height?: number | null; readonly fit?: 'inside' | 'cover' | 'stretch' }
type Room = Partial<Record<'left' | 'top' | 'right' | 'bottom', number>>;

/** A wrong value in a few words, and never the numbers of a whole picture. */
function shown(value: unknown): string {
  if (typeof value === 'string') return `'${value.slice(0, 40)}'`;
  if (typeof value !== 'object' || value === null) return typeof value === 'function' ? 'a function' : String(value);
  if (value instanceof Mask) return 'a mask';
  if (ArrayBuffer.isView(value)) return 'a row of numbers';
  if ('data' in value) return 'a picture';
  if (Array.isArray(value)) return value.length <= 4 ? `[${value.map(shown).join(', ')}]` : `a list of ${value.length.toString()}`;
  return `{${Object.keys(value).slice(0, 6).join(', ')}}`;
}

const isOptions = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value) && !ArrayBuffer.isView(value) && !('data' in value);
const whole = (value: unknown, least: number, most: number, name: string, hint: string): number => Math.round(inRange(value, least, most, name, hint));

function pictureIn(value: unknown, call: string): Picture {
  const picture = checkedPicture(value as Picture);
  if (!picture.width || !picture.height) throw new Error(`${call}: this picture is empty, 0 pixels, so there is nothing to work on. Look at the step that made it.`);
  return picture;
}

/** A color counts in bytes. Numbers that go no higher than 1 are shares, which would be read as nearly black or nearly clear without a word: they are refused. */
function colorIn(color: unknown, name: string): readonly [number, number, number, number] {
  if (color === 'transparent') return [0, 0, 0, 0];
  if (typeof color === 'string') {
    const [, r, g, b] = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/iu.exec(color) ?? [], [red, green, blue] = readColor(r === undefined ? color : `#${r}${r}${g!}${g!}${b!}${b!}`);
    return [red, green, blue, 255];
  }
  if (!Array.isArray(color) || (color.length !== 3 && color.length !== 4) || !color.every((one) => typeof one === 'number' && one >= 0 && one <= 255)) throw new Error(`${name} is a color: '#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] in bytes from 0 to 255, or 'transparent'. Not ${shown(color)}.`);
  const [r, g, b, a = 255] = color as readonly number[], most = Math.max(r!, g!, b!);
  if ((most > 0 && most <= 1) || (a > 0 && a <= 1)) throw new Error(`${name} counts in bytes from 0 to 255, its alpha too (255 is solid), and ${shown(color)} looks like shares from 0 to 1. Multiply them by 255, or write a color that dark as '#rrggbb'.`);
  return [Math.round(r!), Math.round(g!), Math.round(b!), Math.round(a)];
}

function solid(width: number, height: number, [r, g, b, a]: readonly [number, number, number, number]): Picture {
  const out = blankPicture(width, height);
  if (a > 0) new Uint32Array(out.data.buffer).fill((a << 24 | b << 16 | g << 8 | r) >>> 0);
  return out;
}

/** The same of a mask as of a picture: its cover goes along as the clearness of one, and a mask of a photo goes on belonging to that photo, changed alike. */
function ofCover(given: unknown, call: string, change: (picture: Picture) => Picture): Picture | Mask | Cover {
  const cover = given instanceof Mask ? given : typeof given === 'object' && given !== null && 'data' in given ? asCover(given) : null;
  if (!cover) return change(given as Picture);
  const { data, height, width } = cover, bytes = new Uint8ClampedArray(data.length * 4);
  if (!width || !height) throw new Error(`${call}: this mask is empty, 0 pixels, so there is nothing to work on. Look at the step that made it.`);
  for (let p = 0; p < data.length; p += 1) bytes[p * 4 + 3] = data[p]!;
  const made = change({ width, height, left: 0, top: 0, data: bytes }), own = Uint8Array.from({ length: made.width * made.height }, (_, p) => made.data[p * 4 + 3]!);
  const { left, top } = made, of = given instanceof Mask ? given.picture : null;
  // Of some masks only the size of their photo is known.
  return of ? new Mask(of.data.length ? change(of) : { width: made.width, height: made.height, left: (of.left || 0) + left, top: (of.top || 0) + top, data: new Uint8ClampedArray(0) }, own) : { width: made.width, height: made.height, data: own };
}

/** The picture or mask in a new size, given as {width, height, fit} or as a width and a height in pixels: one side alone keeps the shape, and with both `fit` is 'inside' (all of it, the default), 'cover' (fills the size and crops) or 'stretch'; made less than half as large, each new pixel is the average of all that it covers, and else it is read through four by four pixels in linear light, held between them so that no rings show. */
function resize<T extends Picture | Mask | Cover>(picture: T, to: Size | number | null, height?: number | Size | null, how?: Size): T { return ofCover(picture, 'resize(pictureOrMask, {width, height, fit})', (one) => resized(one, to, height, how)) as T; }
function resized(picture: Picture, to: Size | number | null, height?: number | Size | null, how?: Size): Picture {
  const call = 'resize(picture, {width, height, fit})', given = pictureIn(picture, call);
  let wanted: Readonly<Record<string, unknown>>;
  if (isOptions(to) || (isOptions(height) && how !== undefined)) {
    if (!isOptions(to) || height !== undefined || how !== undefined) throw new Error(`${call}: the size is given once, as {width, height, fit} or as a width and a height with {fit} after them.`);
    wanted = to;
  } else {
    const rest: unknown = how ?? (isOptions(height) ? height : {}), byPlace: Readonly<Record<string, unknown>> = { width: to ?? undefined, height: isOptions(height) ? undefined : height ?? undefined };
    if (to !== null && to !== undefined && typeof to !== 'number') throw new Error(`${call}: a size is {width, height, fit}, or a width and a height in pixels. Not ${shown(to)}.`);
    if (!isOptions(rest)) throw new Error(`${call}: after a width and a height comes {fit}, as in resize(picture, 800, 600, {fit: 'cover'}). Not ${shown(rest)}.`);
    const twice = ['width', 'height'].find((side) => byPlace[side] !== undefined && rest[side] !== undefined && rest[side] !== byPlace[side]);
    if (twice !== undefined) throw new Error(`${call}: ${twice} is given twice, as ${shown(byPlace[twice])} and as ${shown(rest[twice])}.`);
    wanted = { ...rest, ...(byPlace.width === undefined ? {} : { width: byPlace.width }), ...(byPlace.height === undefined ? {} : { height: byPlace.height }) };
  }
  const { fit, height: down, width: across, ...more } = wanted, odd = Object.keys(more)[0];
  if (odd !== undefined) throw new Error(`resize takes {width, height, fit}, not ${odd}. A size is in pixels: resize(picture, {width: 800}).`);
  return inNewSize(given, { ...(across === undefined || across === null ? {} : { width: across as number }), ...(down === undefined || down === null ? {} : { height: down as number }), ...(fit === undefined ? {} : { fit: fit as 'inside' }) });
}

/** The part of the picture or mask inside a box, [left, top, right, bottom] or {left, top, right, bottom} in its own pixels from its upper left corner, as `bounds` and `calmest` give one, cut to the picture; the part goes on knowing where it lay. */
function crop<T extends Picture | Mask | Cover>(picture: T, box: readonly number[] | Readonly<Record<'left' | 'top' | 'right' | 'bottom', number>>): T { return ofCover(picture, 'crop(pictureOrMask, box)', (one) => cropped(one, box)) as T; }
function cropped(picture: Picture, box: readonly number[] | Readonly<Record<'left' | 'top' | 'right' | 'bottom', number>>): Picture {
  const call = 'crop(picture, box)', given = pictureIn(picture, call), { height, width } = given, form = `${call}: a box is [left, top, right, bottom] or {left, top, right, bottom}, in pixels from the upper left corner of the picture.`;
  if (box === undefined) throw new Error(`${form} Without a box, trim(picture) cuts the clear edges off.`);
  const sides: readonly unknown[] | null = Array.isArray(box) ? box : isOptions(box) ? [box.left, box.top, box.right, box.bottom] : null;
  if (sides?.length !== 4 || !sides.every((one) => typeof one === 'number' && Number.isFinite(one))) throw new Error(`${form} Not ${shown(box)}: right is left + width, and bottom is top + height.`);
  const [l, t, r, b] = (sides as readonly number[]).map(Math.round) as [number, number, number, number], inside = { left: Math.max(0, l), top: Math.max(0, t), right: Math.min(width, r), bottom: Math.min(height, b) };
  if (inside.right <= inside.left || inside.bottom <= inside.top) throw new Error(`${call}: the box ${shown([l, t, r, b])} holds nothing of this picture, which goes from 0, 0 to ${width.toString()}, ${height.toString()}. Right lies past left, and bottom past top.`);
  return { ...cut({ ...given, left: 0, top: 0 }, inside), left: given.left + inside.left, top: given.top + inside.top };
}

/** The color that most of the outermost pixels have; null where one of them is clear, for then the clear edge is what goes. */
function borderColor({ data, height, width }: Picture): readonly [number, number, number] | null {
  const sums = new Map<number, [number, number, number, number]>();
  const isSeen = (x: number, y: number): boolean => {
    const at = (y * width + x) * 4;
    if (data[at + 3] === 0) return false;
    // Colors that are next to each other count as one: a border has grain.
    const key = data[at]! >> 3 << 10 | data[at + 1]! >> 3 << 5 | data[at + 2]! >> 3, sum = sums.get(key) ?? [0, 0, 0, 0];
    sum[0] += data[at]!; sum[1] += data[at + 1]!; sum[2] += data[at + 2]!; sum[3] += 1;
    sums.set(key, sum);
    return true;
  };
  for (let x = 0; x < width; x += 1) if (!isSeen(x, 0) || !isSeen(x, height - 1)) return null;
  for (let y = 0; y < height; y += 1) if (!isSeen(0, y) || !isSeen(width - 1, y)) return null;
  const [r, g, b, many] = [...sums.values()].reduce((most, sum) => (sum[3] > most[3] ? sum : most));
  return [r / many, g / many, b / many];
}

/** The ground of a photo gets darker and lighter by far more than a border has grain, but slowly: what lies on it begins with a step from one pixel to another so many away. */
const STEP = 3;
/** A row lies beside the thing as long as no step in it is so many times as large as the largest in the frame, which is the grain of the ground; a frame is so wide, as a share of the shorter side, and one with a step larger than that has an edge in it and is no one ground. */
const GRAIN = 1.5, FRAME = 0.01, AN_EDGE = 20;
const EVEN = 10;
/** Whether the pixels from one place on, `many` of them `next` apart, go on without a step among them or from those `inward` before them. */
function isWithoutStep(data: Uint8ClampedArray, from: number, many: number, next: number, inward: number, least: number): boolean { return largestStep(data, from, many, next, inward, least) <= least; }
/** The largest step there, or the first one that is larger than `enough`. */
function largestStep(data: Uint8ClampedArray, from: number, many: number, next: number, inward: number, enough: number): number {
  const along = Math.min(STEP, many - 1) * next;
  let most = 0;
  for (let n = 0, at = from; n < many && most <= enough; n += 1, at += next) for (let c = 0; c < 3; c += 1) {
    const own = data[at + c]!, ahead = n * next + along < many * next ? Math.abs(own - data[at + along + c]!) : 0, before = Math.abs(own - data[at - inward + c]!);
    if (ahead > most) most = ahead;
    if (before > most) most = before;
  }
  return most;
}

/** The picture without its edges, as far as they are clear or of one ground: `color`, else the color that most of its border has, with all its slow light and shade, so that a photo is cut to the thing on it; `apart` is how far a channel may lie from that color instead, of 255. */
function trim(picture: Picture, how: { readonly color?: Color; readonly apart?: number } = {}): Picture {
  const call = 'trim(picture, {color, apart})', given = pictureIn(picture, call), { data, height, width } = given;
  if (!isOptions(how)) throw new Error(`trim takes {color, apart}, not ${shown(how)}. A color goes in as trim(picture, {color: '#ffffff'}).`);
  const { apart: asked, color, ...more } = how, apart = asked ?? EVEN, odd = Object.keys(more)[0];
  if (odd !== undefined) throw new Error(`trim takes {color, apart}, not ${odd}. Left out, the clear edges go, or those of the color of its border.`);
  const far = inRange(apart, 0, 255, 'apart', 'It is how far red, green or blue of a pixel may lie from the color and still be edge, of 255.');
  const named = color === undefined ? null : colorIn(color, 'color'), even = named ? (named[3] ? named : null) : borderColor(given), [r, g, b] = even ?? [0, 0, 0];
  const isEdge = even ? (at: number): boolean => data[at + 3] === 0 || (Math.abs(data[at]! - r) <= far && Math.abs(data[at + 1]! - g) <= far && Math.abs(data[at + 2]! - b) <= far) : (at: number): boolean => data[at + 3] === 0;
  let slow = 0;
  if (even && !named && asked === undefined) {
    const deep = Math.max(1, Math.round(Math.min(width, height) * FRAME));
    for (let n = 0; n < deep; n += 1) for (const [from, many, next] of [[n * width, width, 1], [(height - 1 - n) * width, width, 1], [n, height, width], [width - 1 - n, height, width]] as const) slow = Math.max(slow, largestStep(data, from * 4, many, next * 4, 0, AN_EDGE));
    slow = slow > AN_EDGE ? 0 : Math.max(EVEN, slow * GRAIN);
  }
  const isGroundRow = (y: number, out: number): boolean => slow > 0 && isWithoutStep(data, y * width * 4, width, 4, out * width * 4, slow), isGroundColumn = (x: number, out: number): boolean => slow > 0 && isWithoutStep(data, (top * width + x) * 4, bottom - top, width * 4, out * 4, slow);
  const isEdgeRow = (y: number): boolean => { for (let at = y * width * 4, end = at + width * 4; at < end; at += 4) if (!isEdge(at)) return false; return true; };
  let top = 0, bottom = height, left = 0, right = width;
  while (top < height && (isEdgeRow(top) || isGroundRow(top, Math.min(STEP, top)))) top += 1;
  if (top === height) throw new Error(`${call}: all of this picture is ${even ? `of the one color ${colorText(even.slice(0, 3))}` : 'clear'}, so nothing of it would be left. ${even ? `${named ? 'Give another color' : 'Give the color of its edge, as {color}'}, or a smaller apart than ${far.toString()}.` : 'Look at the step that made it.'}`);
  while (isEdgeRow(bottom - 1) || isGroundRow(bottom - 1, -Math.min(STEP, height - bottom))) bottom -= 1;
  const isEdgeColumn = (x: number): boolean => { for (let y = top; y < bottom; y += 1) if (!isEdge((y * width + x) * 4)) return false; return true; };
  while (isEdgeColumn(left) || isGroundColumn(left, Math.min(STEP, left))) left += 1;
  while (isEdgeColumn(right - 1) || isGroundColumn(right - 1, -Math.min(STEP, width - right))) right -= 1;
  return { ...cut({ ...given, left: 0, top: 0 }, { left, top, right, bottom }), left: given.left + left, top: given.top + top };
}

/** The picture with more room around it: `by` is one number of pixels for all four sides, or {left, top, right, bottom}; the room is clear, or of `color`; left and top of the result move with it, so the picture stays where it lay. */
function pad(picture: Picture, by: number | Room, color: Color = 'transparent'): Picture {
  const call = 'pad(picture, by, color)', { data, height, left, top, width } = pictureIn(picture, call);
  const room = (value: unknown, side: string): number => whole(value, 0, 30_000, `${call}: ${side}`, 'It is the room on that side in pixels. crop takes room away.');
  if (typeof by !== 'number' && !isOptions(by)) throw new Error(`${call}: by is one number of pixels for all four sides, or {left, top, right, bottom}. Not ${shown(by)}.`);
  if (typeof by === 'number') room(by, 'by');
  const { bottom = 0, left: first = 0, right = 0, top: high = 0, ...more } = typeof by === 'number' ? { left: by, top: by, right: by, bottom: by } : by, odd = Object.keys(more)[0];
  if (odd !== undefined) throw new Error(`pad takes {left, top, right, bottom} for the room on each side, not ${odd}.`);
  const l = room(first, 'left'), t = room(high, 'top'), out = solid(width + l + room(right, 'right'), height + t + room(bottom, 'bottom'), colorIn(color, 'color'));
  for (let y = 0; y < height; y += 1) out.data.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + t) * out.width + l) * 4);
  return { ...out, left: left - l, top: top - t };
}

/** A mask that is moved goes on belonging to its photo, moved alike. */
const photoOf = (mask: Mask): Picture => mask.picture;

function changed(given: unknown, call: string, change: <T extends Bytes>(data: T, width: number, height: number) => T): Picture | Mask | Cover {
  if (given instanceof Mask) {
    const { data, height, left, top, width } = photoOf(given);
    return new Mask({ width, height, left, top, data: change(data, width, height) }, change(given.data, width, height));
  }
  const own = typeof given === 'object' && given !== null && 'data' in given ? asCover(given) : null;
  if (own) return { width: own.width, height: own.height, data: change(own.data, own.width, own.height) };
  const { data, height, left, top, width } = pictureIn(given, call);
  return { width, height, left, top, data: change(data, width, height) };
}

function mirrored<T extends Bytes>(data: T, width: number, height: number, way: 'across' | 'down'): T {
  const out = data.slice() as T, each = data.length / (width * height), row = width * each;
  if (way === 'down') for (let y = 0; y < height; y += 1) out.set(data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  else {
    const cells = each === 4 ? new Uint32Array(out.buffer, out.byteOffset, width * height) : out;
    for (let y = 0; y < height; y += 1) cells.subarray(y * width, (y + 1) * width).reverse();
  }
  return out;
}

const WAYS = { across: 'across', horizontal: 'across', down: 'down', vertical: 'down' } as const;

/** The picture or mask mirrored: 'across' (the default) swaps left and right, 'down' swaps top and bottom; 'horizontal' and 'vertical' are taken for these. */
function flip<T extends Picture | Mask>(given: T, way: keyof typeof WAYS = 'across'): T {
  const call = 'flip(pictureOrMask, way)';
  if (typeof way !== 'string' || !Object.hasOwn(WAYS, way)) throw new Error(`${call}: way is 'across' (left and right change places) or 'down' (top and bottom do); 'horizontal' and 'vertical' are taken for these. Not ${shown(way)}.`);
  return changed(given, call, (data, width, height) => mirrored(data, width, height, WAYS[way])) as T;
}

/** The picture or mask with left and right swapped: flip(it, 'across'). */
function flipHorizontal<T extends Picture | Mask>(given: T): T { return flip(given, 'across'); }

/** The picture or mask with top and bottom swapped: flip(it, 'down'). */
function flipVertical<T extends Picture | Mask>(given: T): T { return flip(given, 'down'); }

/** The picture turned clockwise by `degrees` about its middle: quarter turns are exact and lose nothing, and any other angle gives a larger picture that holds all of it, with soft edges, unless {keepSize: true} cuts it to the size it had; `color` shows where nothing of it lies, and left out that is clear. */
function rotate(picture: Picture, degrees: number, how: { readonly color?: Color; readonly keepSize?: boolean } = {}): Picture {
  const call = 'rotate(picture, degrees, {color, keepSize})', { data, height, left, top, width } = pictureIn(picture, call);
  if (!isOptions(how)) throw new Error(`rotate takes {color, keepSize} at the end, not ${shown(how)}.`);
  const { color = 'transparent', keepSize = false, ...more } = how, odd = Object.keys(more)[0];
  if (odd !== undefined) throw new Error(`rotate takes {color, keepSize} at the end, not ${odd}. The angle is the second, in degrees clockwise.`);
  if (typeof keepSize !== 'boolean') throw new Error(`keepSize is true or false, not ${shown(keepSize)}: true cuts the turned picture to the size it had.`);
  const ground = colorIn(color, 'color'), turned = turn({ width, height, left: 0, top: 0, data }, degrees);
  let out: Picture = { width: turned.width, height: turned.height, left: turned.left, top: turned.top, data: turned.data };
  // A quarter turn comes back at the corner it had: for the size it had, its middle is laid on the old middle first.
  if (keepSize && (out.width !== width || out.height !== height)) out = cut({ ...out, left: Math.round((width - out.width) / 2), top: Math.round((height - out.height) / 2) }, { left: 0, top: 0, right: width, bottom: height });
  if (ground[3] > 0) out = OVER.composite({ ...solid(out.width, out.height, ground), left: out.left, top: out.top }, out);
  return { ...out, left: left + out.left, top: top + out.top };
}

function slid<T extends Bytes>(data: T, width: number, height: number, right: number, down: number): T {
  const each = data.length / (width * height), out = (data instanceof Uint8ClampedArray ? new Uint8ClampedArray(data.length) : new Uint8Array(data.length)) as T, first = Math.max(0, -right), long = (width - Math.abs(right)) * each;
  for (let y = Math.max(0, -down); y < Math.min(height, height - down); y += 1) {
    const from = (y * width + first) * each;
    out.set(data.subarray(from, from + long), ((y + down) * width + first + right) * each);
  }
  return out;
}

/** The picture or mask moved to the right and down by whole pixels, inside its own size: what leaves is gone, and what comes in is clear, of a mask 0. */
function shift<T extends Picture | Mask>(given: T, right: number, down = 0): T {
  const call = 'shift(pictureOrMask, right, down)', hint = 'It is in pixels, and the size stays: moved by all of its width or height, nothing of it would be left.';
  return changed(given, call, (data, width, height) => slid(data, width, height, whole(right, 1 - width, width - 1, `${call}: right`, hint), whole(down, 1 - height, height - 1, `${call}: down`, hint))) as T;
}

/** A picture of `width` by `height` filled with this one side by side and row by row from the top left, with `gap` clear pixels between; what does not fit whole is cut off at the right and at the bottom. */
function tile(picture: Picture, width: number, height: number, how: { readonly gap?: number } = {}): Picture {
  const call = 'tile(picture, width, height, {gap})', given = pictureIn(picture, call), hint = 'It is the size of the new picture in pixels.';
  if (!isOptions(how)) throw new Error(`tile takes {gap} at the end, not ${shown(how)}.`);
  const { gap = 0, ...more } = how, odd = Object.keys(more)[0];
  if (odd !== undefined) throw new Error(`tile takes {gap} at the end, not ${odd}. The size of the new picture comes before it: tile(picture, width, height).`);
  const wide = whole(width, 1, 30_000, `${call}: width`, hint), high = whole(height, 1, 30_000, `${call}: height`, hint), room = whole(gap, 0, 30_000, 'gap', 'It is the clear room between two of them, in pixels.');
  const out = blankPicture(wide, high), across = given.width + room, down = given.height + room, row = given.width * 4;
  for (let y = 0; y < Math.min(high, given.height); y += 1) for (let x = 0; x < wide; x += across) out.data.set(given.data.subarray(y * row, y * row + Math.min(given.width, wide - x) * 4), (y * wide + x) * 4);
  for (let y = down; y < high; y += 1) out.data.copyWithin(y * wide * 4, (y - down) * wide * 4, (y - down + 1) * wide * 4);
  return { ...out, left: given.left, top: given.top };
}

export const SHAPES = { resize, crop, trim, pad, flip, flipHorizontal, flipVertical, rotate, shift, tile } as const;
export const SHAPES_ALSO = { fit: 'resize', resample: 'resize', cut: 'crop', autoCrop: 'trim', cropToContent: 'trim', extend: 'pad', frame: 'pad', addMargin: 'pad', mirror: 'flip', turn: 'rotate', offset: 'shift', translate: 'shift', move: 'shift', repeat: 'tile', pattern: 'tile' } as const satisfies Readonly<Record<string, keyof typeof SHAPES>>;
