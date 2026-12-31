/** Masks as plain functions: made of a place, a color or a rule, put together and taken apart like sets, moved at their rim, and counted. Each gives a new mask; what is given is never changed. */
import { isRecord } from '@/lib/guards';
import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import { HALF, nearestSet } from '@/lib/automation/programBox/kit/maskPixels';
import { checkedPicture, inkBox, inRange, type Box, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { boxIn, isOutline } from '@/lib/automation/programBox/kit/places';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { checkPoints } from './pixelFilters';
import { aboutColor, isMaskGiven, lightIn10k, maskGiven, maskInPhoto, numberGiven, optionsGiven, photoOfMask, rgbGiven, shownGiven, type ColorGiven, type GridGiven, type MaskGiven, type PictureGiven } from './pixelMeasures';

type Rule = (r: number, g: number, b: number, a: number, x: number, y: number) => unknown;
const PLACES = 'a box [left, top, right, bottom], an outline [[x, y], [x, y], [x, y], …], a circle {cx, cy, r}, or a rule (r, g, b, a, x, y) => how much of that pixel belongs, 0 to 1';
const outside = (what: string, { height, width }: Picture): Error => new Error(`mask: this ${what} holds no pixel of the picture, which is ${width.toString()} by ${height.toString()}, so the mask would be empty. Places count the picture's own pixels from its upper left corner.`);

function byRule(photo: Picture, rule: Rule): Mask {
  const { data, height, width } = photo, cover = new Uint8Array(width * height);
  for (let y = 0, p = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1, at += 4) {
    const much = rule(data[at]!, data[at + 1]!, data[at + 2]!, data[at + 3]!, x, y);
    if (much === true) cover[p] = 255;
    else if (typeof much === 'number' && much >= 0 && much <= 1) cover[p] = Math.round(much * 255);
    else if (much !== false) throw new Error(`The rule given to mask says how much of each pixel belongs, from 0 to 1 (true and false count as 1 and 0); at ${x.toString()}, ${y.toString()} it gave ${shownGiven(much)}.${typeof much === 'number' && much > 1 ? ' Divide what it gives by 255.' : ''}`);
  }
  return new Mask(photo, cover);
}
/** Its rim is one pixel soft, as the kit cuts a circle. */
function byCircle(photo: Picture, given: Record<string, unknown>): Mask {
  const { cx, cy, r, ...rest } = given, { height, width } = photo;
  if (typeof cx !== 'number' || typeof cy !== 'number' || typeof r !== 'number' || ![cx, cy, r].every(Number.isFinite) || r <= 0 || Object.keys(rest).length) throw new Error(`A circle is {cx, cy, r}: its middle and how far it reaches, in pixels, as in mask(picture, {cx: 200, cy: 150, r: 80}); this is ${shownGiven(given)}.`);
  const cover = new Uint8Array(width * height), reach = r + 0.5, whole = r < 0.5 ? -1 : (r - 0.5) ** 2;
  let isThere = false;
  for (let y = Math.max(0, Math.floor(cy - reach)); y < Math.min(height, Math.ceil(cy + reach)); y += 1) for (let x = Math.max(0, Math.floor(cx - reach)); x < Math.min(width, Math.ceil(cx + reach)); x += 1) {
    const u = x + 0.5 - cx, v = y + 0.5 - cy, far = u * u + v * v, much = far <= whole ? 255 : Math.round(Math.min(1, Math.max(0, reach - Math.sqrt(far))) * 255);
    if (much) { cover[y * width + x] = much; isThere = true; }
  }
  if (!isThere) throw outside('circle', photo);
  return new Mask(photo, cover);
}
function byPlace(photo: Picture, what: unknown): Mask {
  if (typeof what === 'function') return byRule(photo, what as Rule);
  if (isMaskGiven(what)) return maskInPhoto(photo, what, 'mask');
  if (isRecord(what) && ('cx' in what || 'cy' in what || 'r' in what)) return byCircle(photo, what);
  const box = boxIn(what);
  if (box) {
    const [left, top, right, bottom] = box as [number, number, number, number];
    if (right <= left || bottom <= top) throw new Error(`mask: the box [${box.join(', ')}] ends before it begins. A box is its two corners [left, top, right, bottom], not a corner and a size: [left, top, left + width, top + height].`);
    const made = maskOf(photo, box);
    if (!made.box.right) throw outside('box', photo);
    return made;
  }
  if (isOutline(what)) { checkPoints(what, 'mask'); const made = maskOf(photo, what); if (!made.box.right) throw outside('outline', photo); return made; }
  if (isRecord(what) && 'data' in what) return maskInPhoto(photo, what, 'mask');
  if (Array.isArray(what) && what.length && what.every((one) => typeof one === 'object' && one !== null)) return what.map((one) => byPlace(photo, one)).reduce((all, one) => all.join(one));
  throw new Error(`mask(picture, what): what is to be masked is ${PLACES}; this is ${shownGiven(what)}.`);
}
/** A mask of a picture from a box [left, top, right, bottom] or {left, top, right, bottom}, an outline [[x, y], …], a circle {cx, cy, r}, or a rule (r, g, b, a, x, y) that says how much of each pixel belongs, 0 to 1 or true and false; places count the picture's own pixels. */
function mask(picture: PictureGiven, what: unknown): Mask {
  return byPlace(checkedPicture(picture as Picture), what);
}

/** A mask of what is lighter than `at` in a picture, what is clear left out, or of what is more than `at` in a mask; `at` goes from 0 to 1 (0.5 if none is given), a number above 1 is read as bytes, and {above: false} gives what is not above it. */
function threshold(of: PictureGiven | Mask, at?: unknown, how?: unknown): Mask {
  const usage = 'threshold(picture, 0.5, {above: false})', named: { readonly at?: unknown; readonly above?: unknown } = typeof at === 'number' || at === undefined || at === null ? {} : optionsGiven(at, ['at', 'above'], usage), later: { readonly above?: unknown } = optionsGiven(how, ['above'], usage);
  const given = (typeof at === 'number' ? at : named.at) ?? 0.5, isAbove = later.above ?? named.above ?? true;
  if (typeof given !== 'number' || !(given >= 0 && given <= 255)) throw new Error(`at goes from 0 to 1, or up to 255 when it is meant in bytes, not ${shownGiven(given)}. 0.5 parts the light half from the dark.`);
  if (typeof isAbove !== 'boolean') throw new Error(`above is true or false, not ${shownGiven(isAbove)}: true keeps what is lighter than \`at\`, false what is not.`);
  // Rounded, so that a share like 0.2 is exactly the byte it stands for, and a pixel just as light is not above it.
  const level = Math.round((given > 1 ? given : given * 255) * 1e6) / 1e6;
  if (isMaskGiven(of)) {
    const from = maskGiven(of, 'threshold'), { data } = from, cover = new Uint8Array(data.length);
    for (let p = 0; p < data.length; p += 1) if ((data[p]! > level) === isAbove) cover[p] = 255;
    return new Mask(photoOfMask(from), cover);
  }
  const photo = checkedPicture(of as Picture), { data } = photo, cover = new Uint8Array(photo.width * photo.height), edge = level * 10_000, light = lightIn10k;
  for (let p = 0, from = 0; p < cover.length; p += 1, from += 4) if (data[from + 3]! >= HALF && (light(data[from]!, data[from + 1]!, data[from + 2]!) > edge) === isAbove) cover[p] = 255;
  return new Mask(photo, cover);
}

/** A mask of all in a picture that has about a color, '#rrggbb' or [r, g, b]: up to `apart` from it (12 if none is given, counted as the color step counts it) a pixel is all there, and a little farther it fades out; 'transparent' gives what is clear. */
function colorMask(picture: PictureGiven, color: ColorGiven, how?: unknown): Mask {
  const photo = checkedPicture(picture as Picture), { data } = photo, cover = new Uint8Array(photo.width * photo.height), apart = numberGiven(how, 'apart', "colorMask(picture, '#d0312d', {apart: 20})") ?? 12;
  if (typeof color === 'string' && color.trim().toLowerCase() === 'transparent') { for (let p = 0; p < cover.length; p += 1) cover[p] = 255 - data[p * 4 + 3]!; return new Mask(photo, cover); }
  const near = aboutColor(rgbGiven(color), inRange(apart, 1, 200, 'apart', 'It is how far a color may lie from the one named and still be taken for it: 12 is near, 40 is loose.'));
  for (let p = 0, at = 0; p < cover.length; p += 1, at += 4) {
    const a = data[at + 3]!;
    if (a === 0) continue;
    const much = near(data[at]!, data[at + 1]!, data[at + 2]!);
    cover[p] = a === 255 ? much : Math.round(much * a / 255);
  }
  return new Mask(photo, cover);
}

/** Of a mask its other side, as a new mask; of a picture its negative, as a new picture whose cover stays as it was. */
function invert(mask: Mask): Mask;
function invert(picture: Picture): Picture;
function invert(of: GridGiven): Mask | Picture;
function invert(of: MaskGiven): Mask | Picture {
  if (isMaskGiven(of)) {
    const from = maskGiven(of, 'invert'), { data } = from, cover = new Uint8Array(data.length);
    for (let p = 0; p < data.length; p += 1) cover[p] = 255 - data[p]!;
    return new Mask(photoOfMask(from), cover);
  }
  const photo = checkedPicture(of as Picture), data = photo.data.slice();
  for (let at = 0; at < data.length; at += 4) { data[at] = 255 - data[at]!; data[at + 1] = 255 - data[at + 1]!; data[at + 2] = 255 - data[at + 2]!; }
  return { ...photo, data };
}

/** The masks of a set: the first as it is, the others laid into its picture. A list in place of several is taken, too. */
function setGiven(called: string, given: readonly unknown[]): { readonly first: Mask; readonly others: readonly Mask[] } {
  const [one] = given, all = given.length === 1 && Array.isArray(one) && one.length > 0 && one.every((each) => each instanceof Mask || (isRecord(each) && 'data' in each)) ? one as readonly unknown[] : given;
  if (!all.length) throw new Error(`${called} needs a mask, as in ${called}(mask, other).`);
  const first = maskGiven(all[0], called), photo = photoOfMask(first);
  return { first, others: all.slice(1).map((each) => { if (each === undefined || each === null) throw new Error(`${called}: one of the masks is ${String(each)}. Each is a mask, as mask(picture, …) gives one, or a place in the picture.`); return maskInPhoto(photo, each, called); }) };
}
/** All that lies in any of the masks, as one new mask: where two of them meet in a soft rim, no seam stays between them; a picture counts as what is painted in it. */
function union(...masks: readonly unknown[]): Mask {
  const { first, others } = setGiven('union', masks);
  return others.length ? others.reduce((all, one) => all.join(one), first) : new Mask(photoOfMask(first), first.data.slice());
}

/** Only what lies in every one of the masks, as a new mask; a picture counts as what is painted in it. */
function intersect(...masks: readonly unknown[]): Mask {
  const { first, others } = setGiven('intersect', masks);
  return others.length ? others.reduce((all, one) => all.only(one), first) : new Mask(photoOfMask(first), first.data.slice());
}

/** The first mask without all that lies in the others, as a new mask, however much goes; a picture counts as what is painted in it. */
function subtract(mask: MaskGiven, ...others: readonly unknown[]): Mask {
  const { first, others: off } = setGiven('subtract', [mask, ...others]), cover = first.data.slice();
  if (!off.length) throw new Error('subtract needs what is to go, too: subtract(mask, other).');
  for (const { data } of off) for (let p = 0; p < cover.length; p += 1) { const left = 255 - data[p]!; if (left < cover[p]!) cover[p] = left; }
  return new Mask(photoOfMask(first), cover);
}

export interface Bounds extends Box { readonly width: number; readonly height: number; readonly centerX: number; readonly centerY: number }
/** The box around all of a mask as {left, top, right, bottom, width, height, centerX, centerY}, in pixels, and all of them 0 when it is empty; of a picture, the box around what is painted in it. */
function bounds(mask: MaskGiven): Bounds {
  const { bottom, left, right, top } = !isMaskGiven(mask) && isRecord(mask) && 'data' in mask ? inkBox({ ...checkedPicture(mask as Picture), left: 0, top: 0 }) ?? { left: 0, top: 0, right: 0, bottom: 0 } : maskGiven(mask, 'bounds').box;
  return { left, top, right, bottom, width: right - left, height: bottom - top, centerX: (left + right) / 2, centerY: (top + bottom) / 2 };
}

/** How many pixels a mask holds, one that is half covered counting as half; of a picture, how many are painted. */
function count(mask: MaskGiven): number {
  return maskGiven(mask, 'count').size;
}

/** The share of its picture that a mask holds, 0 to 1; of a picture, the share that is painted. */
function coverage(mask: MaskGiven): number {
  const { data, height, width } = maskGiven(mask, 'coverage');
  let sum = 0;
  for (let p = 0; p < data.length; p += 1) sum += data[p]!;
  return sum / 255 / Math.max(1, width * height);
}

export interface Piece { /** Around all of it, in pixels of the picture. */ readonly box: Box; /** Its pixels, one that is half covered as half. */ readonly count: number; /** Where its weight lies, [x, y]. */ readonly center: readonly [number, number]; /** Made when it is asked for, and no part of what a program prints of a piece. */ readonly mask: Mask }
/** The pieces of a mask that each hang together, as [{mask, box, count, center}], the largest first; pixels that touch at a corner belong together, a soft rim goes with the piece next to it, and pieces of fewer than `min` pixels (20 if none is given) are left out; of a picture, the pieces of what is painted. */
function components(mask: MaskGiven, how?: unknown): Piece[] {
  const whole = maskGiven(mask, 'components'), { data, width } = whole, at = whole.box, photo = photoOfMask(whole);
  const min = inRange(numberGiven(how, 'min', 'components(mask, {min: 20})') ?? 20, 0, 1e9, 'min', 'It is the fewest pixels a piece must have.');
  if (!at.right) return [];
  const wide = at.right - at.left, high = at.bottom - at.top, part = new Uint8Array(wide * high), body = new Uint8Array(part.length);
  let hasSoft = false;
  for (let y = 0, q = 0; y < high; y += 1) for (let x = 0, p = (y + at.top) * width + at.left; x < wide; x += 1, p += 1, q += 1) { const much = data[p]!; part[q] = much; if (much >= HALF) body[q] = 1; else if (much) hasSoft = true; }
  const { components: found, labels } = labelComponents(body, wide, high, 8);
  if (!found.length) return [];
  if (hasSoft) { const near = nearestSet(body, { width: wide, height: high }); for (let q = 0; q < part.length; q += 1) if (part[q] && !body[q]) labels[q] = labels[q + near.dy[q]! * wide + near.dx[q]!]!; }
  const many = found.length + 1, sum = new Float64Array(many), across = new Float64Array(many), down = new Float64Array(many), lefts = new Int32Array(many).fill(wide), tops = new Int32Array(many).fill(high), rights = new Int32Array(many), bottoms = new Int32Array(many);
  for (let y = 0, q = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1, q += 1) {
    const much = part[q]!;
    if (!much) continue;
    const id = labels[q]!;
    sum[id]! += much; across[id]! += much * (x + 0.5); down[id]! += much * (y + 0.5);
    if (x < lefts[id]!) lefts[id] = x;
    if (x >= rights[id]!) rights[id] = x + 1;
    if (y < tops[id]!) tops[id] = y;
    bottoms[id] = y + 1;
  }
  const alone = (id: number): Mask => {
    const cover = new Uint8Array(data.length);
    for (let y = tops[id]!; y < bottoms[id]!; y += 1) for (let x = lefts[id]!, q = y * wide + x, p = (y + at.top) * width + at.left + x; x < rights[id]!; x += 1, q += 1, p += 1) if (labels[q] === id) cover[p] = part[q]!;
    return new Mask(photo, cover);
  };
  const pieces: Piece[] = [];
  for (let id = 1; id < many; id += 1) {
    const pixels = Math.round(sum[id]! / 255);
    if (pixels < min) continue;
    let made: Mask | undefined;
    const piece = { box: { left: at.left + lefts[id]!, top: at.top + tops[id]!, right: at.left + rights[id]!, bottom: at.top + bottoms[id]! }, count: pixels, center: [Math.round((at.left + across[id]! / sum[id]!) * 100) / 100, Math.round((at.top + down[id]! / sum[id]!) * 100) / 100] as const };
    pieces.push(Object.defineProperty(piece, 'mask', { enumerable: false, get: () => made ??= alone(id) }) as Piece);
  }
  return pieces.sort((one, other) => other.count - one.count);
}

/** A mask with its rim moved outward by `by` pixels, soft or hard as it was; a picture counts as what is painted in it. */
function grow(mask: MaskGiven, by: unknown): Mask {
  return maskGiven(mask, 'grow').grow(numberGiven(by, 'by', 'grow(mask, 3)') as number);
}

/** A mask with its rim moved inward by `by` pixels, soft or hard as it was; a picture counts as what is painted in it. */
function shrink(mask: MaskGiven, by: unknown): Mask {
  return maskGiven(mask, 'shrink').shrink(numberGiven(by, 'by', 'shrink(mask, 3)') as number);
}

/** A mask with a rim that fades over about `by` pixels to both sides of where it was; a picture counts as what is painted in it. */
function soften(mask: MaskGiven, by: unknown): Mask {
  return maskGiven(mask, 'soften').soften(numberGiven(by, 'by', 'soften(mask, 4)') as number);
}

/** A mask grown by `by` pixels and shrunk again by as much, which closes gaps and notches that are narrower; a picture counts as what is painted in it. */
function close(mask: MaskGiven, by: unknown): Mask {
  const far = numberGiven(by, 'by', 'close(mask, 3)') as number;
  return maskGiven(mask, 'close').grow(far).shrink(far);
}

/** So many pixels in from its outline a mask may still be soft: that is its rim. */
const RIM = 3;
/** A place that is only half covered, as a rule of color leaves them all over a thing, is a hole as well: whatever is not covered whole, and not reached from the outside but through the rim. */
function pitsFilled(mask: Mask, most: number): Mask {
  const { data, height, width } = mask, out = data.slice(), isOut = new Uint8Array(data.length), row: number[] = [];
  const reach = (p: number, isIn: (at: number) => boolean, seen: Uint8Array): void => {
    if (seen[p] || !isIn(p)) return;
    seen[p] = 1; row.push(p);
  };
  const around = (isIn: (at: number) => boolean, seen: Uint8Array, take?: (at: number) => void): void => {
    for (let p = row.pop(); p !== undefined; p = row.pop()) { const x = p % width; take?.(p); if (x) reach(p - 1, isIn, seen); if (x < width - 1) reach(p + 1, isIn, seen); if (p >= width) reach(p - width, isIn, seen); if (p + width < data.length) reach(p + width, isIn, seen); }
  };
  const isClear = (p: number): boolean => data[p]! < HALF;
  for (let x = 0; x < width; x += 1) { reach(x, isClear, isOut); reach(data.length - 1 - x, isClear, isOut); }
  for (let y = 0; y < height; y += 1) { reach(y * width, isClear, isOut); reach(y * width + width - 1, isClear, isOut); }
  around(isClear, isOut);
  const seen = new Uint8Array(data.length), isNear = grownBy(isOut, width, height, RIM), isPit = (p: number): boolean => data[p]! < 255 && !isNear[p];
  for (let p = 0; p < data.length; p += 1) {
    if (seen[p] || !isPit(p)) continue;
    const own: number[] = [];
    reach(p, isPit, seen); around(isPit, seen, (at) => own.push(at));
    // A clear hole that is larger than was asked for stays, with its soft rim; the kit has filled the others.
    if (own.length <= most) for (const at of own) out[at] = 255;
  }
  return new Mask(photoOfMask(mask), out);
}
/** What lies within so many pixels across or down of what is set. */
function grownBy(is: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const across = new Uint8Array(is.length), out = new Uint8Array(is.length);
  for (let y = 0; y < height; y += 1) for (let x = 0, last = -Infinity, back = -Infinity; x < width; x += 1) { const p = y * width + x, q = y * width + width - 1 - x; if (is[p]) last = x; if (x - last <= by) across[p] = 1; if (is[q]) back = x; if (x - back <= by) across[q] = 1; }
  for (let x = 0; x < width; x += 1) for (let y = 0, last = -Infinity, back = -Infinity; y < height; y += 1) { const p = y * width + x, q = (height - 1 - y) * width + x; if (across[p]) last = y; if (y - last <= by) out[p] = 1; if (across[q]) back = y; if (y - back <= by) out[q] = 1; }
  return out;
}

/** A mask with its closed holes filled, also those that are only half covered: those up to a hundredth of its own size, or up to `most` pixels if that is given, Infinity for every one; its outline stays as soft as it was, and a picture counts as what is painted in it. */
function fillHoles(mask: MaskGiven, most?: unknown): Mask {
  const given = numberGiven(most, 'most', 'fillHoles(mask, 400)'), whole = maskGiven(mask, 'fillHoles');
  const filled = given === undefined ? whole.fillHoles() : whole.fillHoles(given as number);
  return pitsFilled(filled, given === undefined ? whole.size / 100 : given as number);
}

/** Only the largest piece of a mask that hangs together, or the `many` largest; a picture counts as what is painted in it. */
function biggest(mask: MaskGiven, many?: unknown): Mask {
  const given = numberGiven(many, 'many', 'biggest(mask, 2)'), whole = maskGiven(mask, 'biggest');
  return given === undefined ? whole.biggest() : whole.biggest(given as number);
}

export const MASKS = { mask, threshold, colorMask, invert, union, intersect, subtract, bounds, count, coverage, components, grow, shrink, soften, close, fillHoles, biggest } as const;
export const MASKS_ALSO = {
  polygonMask: 'mask', rectMask: 'mask', maskFrom: 'mask', binarize: 'threshold', selectColor: 'colorMask', maskByColor: 'colorMask', colorRange: 'colorMask', negate: 'invert', not: 'invert',
  or: 'union', add: 'union', and: 'intersect', minus: 'subtract', exclude: 'subtract', bbox: 'bounds', boundingBox: 'bounds', maskBox: 'bounds', box: 'bounds', area: 'count', pixels: 'count',
  share: 'coverage', fraction: 'coverage', blobs: 'components', regions: 'components', pieces: 'components', connected: 'components', dilate: 'grow', erode: 'shrink', feather: 'soften', largest: 'biggest',
} as const satisfies Readonly<Record<string, keyof typeof MASKS>>;
