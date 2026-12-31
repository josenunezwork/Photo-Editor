/** What a program measures of a picture, as plain functions that change nothing: its colors and its light, how crisp and how level it is, how far two colors lie apart, and where two pictures differ. */
import { isRecord } from '@/lib/guards';
import { samplesOf, tonesIn } from '@/lib/automation/programBox/kit/colorsIn';
import { asCover, isCoverGrid } from '@/lib/automation/programBox/kit/grids';
import { levelAngle } from '@/lib/automation/programBox/kit/levelTurn';
import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import { HALF } from '@/lib/automation/programBox/kit/maskPixels';
import { blankPicture, checkedPicture, colorText, cut, inRange, measure, resize, type Box, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { boxIn, isOutline } from '@/lib/automation/programBox/kit/places';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/marketplace/color';
import { readPhotoSharpness } from '@/lib/photoBlurReading';
import { chooseParts, SMALL_EDGE } from '@/lib/pixelOps/photoSoftnessSquares';

import { everydayName } from './pixelColors';
import { checkPoints } from './pixelFilters';
import { SEEING } from './pixelSeeing';

/** What code of a program's own makes: four numbers for each pixel of a picture, or one for each of a mask (grids.ts). */
export interface GridGiven { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }
export type PictureGiven = Picture | GridGiven;
/** Where a mask is expected, a picture counts as what is painted in it. */
export type MaskGiven = Mask | GridGiven;
export type ColorGiven = string | ArrayLike<number>;
export type Rgb = readonly [number, number, number];
type Numbers = [number, number, number];
interface Sized { readonly width: number; readonly height: number }

const isThenable = (value: unknown): boolean => typeof (value as { readonly then?: unknown } | null | undefined)?.then === 'function';
const isList = (value: unknown): value is ArrayLike<unknown> => Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));
const nameOf = (usage: string): string => usage.slice(0, usage.indexOf('('));

/** What was handed over, in few words, for the sentence that refuses it. */
export function shownGiven(value: unknown): string {
  if (typeof value === 'string') return `“${value.slice(0, 40)}”`;
  if (typeof value === 'function') return 'a function';
  if (value instanceof Mask) return 'a mask';
  if (isList(value)) return `[${Array.from(value).slice(0, 6).map(String).join(', ')}${value.length > 6 ? ', …' : ''}]`;
  if (isThenable(value)) return 'a promise: put `await` before it';
  if (isRecord(value)) return 'data' in value ? 'a picture or a grid' : `{${Object.keys(value).slice(0, 6).join(', ')}}`;
  return String(value);
}

type Options<Name extends string> = { readonly [name in Name]?: unknown };
/** The options of a call by their names; one that is not known is refused with those that are. `usage` is the call as it is written. */
export function optionsGiven<Name extends string>(given: unknown, names: readonly Name[], usage: string): Options<Name> {
  if (given === undefined || given === null) return {} as Options<Name>;
  if (!isRecord(given) || given instanceof Mask || 'data' in given || isThenable(given) || isList(given)) throw new Error(`${nameOf(usage)} takes its options as {${names.join(', ')}}, as in ${usage}; this is ${shownGiven(given)}.`);
  for (const name of Object.keys(given)) if (!names.includes(name as Name)) throw new Error(`“${name}” is no option of ${nameOf(usage)}: it knows ${names.join(', ')}, as in ${usage}.`);
  return given as Options<Name>;
}
/** A number that is given by its place, or by its name in the options. */
export const numberGiven = (given: unknown, name: string, usage: string): unknown => (typeof given === 'number' || given === undefined || given === null ? given ?? undefined : optionsGiven(given, [name], usage)[name]);

function wholeGiven(value: unknown, least: number, most: number, name: string, hint: string): number {
  const given = inRange(value, least, most, name, hint);
  if (!Number.isInteger(given)) throw new Error(`${name} is a whole number from ${least.toString()} to ${most.toString()}, not ${given.toString()}. ${hint}`);
  return given;
}

/** A color as its red, green and blue from 0 to 255, from every form a program writes it in. */
export function rgbGiven(color: unknown): Rgb {
  if (isThenable(color)) throw new Error('This color is a promise: put `await` before it.');
  if (typeof color === 'string') {
    const text = color.trim(), long = /^#([0-9a-f]{6})$/iu.exec(text)?.[1], short = /^#([0-9a-f]{3})$/iu.exec(text)?.[1], digits = long ?? short?.replace(/./gu, '$&$&');
    if (digits) { const value = Number.parseInt(digits, 16); return [value >>> 16, value >>> 8 & 255, value & 255]; }
    if (text.toLowerCase() === 'transparent') throw new Error("'transparent' has no red, green and blue, so it is no color here: write one as '#rrggbb', '#rgb' or [r, g, b].");
  } else if (isList(color) && (color.length === 3 || color.length === 4)) {
    const [r, g, b] = Array.from(color);
    if ([r, g, b].every((one) => typeof one === 'number' && one >= 0 && one <= 255)) return [r as number, g as number, b as number];
  }
  throw new Error(`${shownGiven(color)} is not a color here: write it as '#rrggbb', '#rgb' or [r, g, b] with numbers from 0 to 255.`);
}

/** The light of a color in ten thousandths of a byte, weighed as `measure` in pictures.ts weighs it. In whole numbers, and brought to a share in one step: a gray is exactly as light as its bytes say, and white is 1. */
export const lightIn10k = (r: number, g: number, b: number): number => r * 2126 + g * 7152 + b * 722;
const WHITE = 255 * 10_000;

/** A color fades out from `apart` up to this many times as far, as in the kit's `color` step. */
const FADES = 1.5;
/**
 * How much of a pixel has about a color, 0 to 255. It is the reckoning of `ofColor` in maskColors.ts, number for number, with the color named
 * instead of read at a spot: pixelMasks.test.ts fails when the two differ.
 */
export function aboutColor([r, g, b]: Rgb, apart: number): (red: number, green: number, blue: number) => number {
  const light = (r * 0.3 + g * 0.59 + b * 0.11) * 0.5, warm = (r - g) * 0.8, cool = (b - g) * 0.8;
  return (red, green, blue) => {
    const u = (red * 0.3 + green * 0.59 + blue * 0.11) * 0.5 - light, v = (red - green) * 0.8 - warm, w = (blue - green) * 0.8 - cool, off = Math.sqrt(u * u + v * v + w * w) / apart;
    return off <= 1 ? 255 : off < FADES ? Math.floor((FADES - off) / (FADES - 1) * 255) : 0;
  };
}

/** The picture a mask was made of: a new mask of the same picture is made with it. */
export const photoOfMask = (mask: Mask): Picture => mask.picture;
export const isMaskGiven = (value: unknown): value is Mask | Sized => value instanceof Mask || isCoverGrid(value);
const isPictureLike = (value: unknown): value is Picture => isRecord(value) && !isThenable(value) && 'data' in value && !isMaskGiven(value);

/** What `maskOf` in the kit takes for a place in a photo, told here so that what it does not take is refused in the words of this floor. */
const isPlaceGiven = (given: unknown): boolean => isMaskGiven(given) || isPictureLike(given) || boxIn(given) !== null || isOutline(given) || (Array.isArray(given) && given.length > 0 && given.every(isPlaceGiven));
/** A mask of the photo's own size from whatever limits a measure or goes into a set: a mask, a grid, a box, an outline, a thing that was cut out, or a list of these. */
export function maskInPhoto(photo: Picture, given: unknown, called: string): Mask {
  const { height, width } = photo, misfit = (one: unknown): Sized | null => (isMaskGiven(one) ? (one.width === width && one.height === height ? null : one) : Array.isArray(one) ? one.map(misfit).find((each) => each !== null) ?? null : null), other = misfit(given);
  if (isThenable(given)) throw new Error(`${called}: the mask is a promise: put \`await\` before it.`);
  if (other) throw new Error(`${called}: the mask is ${other.width.toString()} by ${other.height.toString()} pixels and the picture ${width.toString()} by ${height.toString()}. A mask goes with a picture of its own size: make it of this one, as mask(picture, …) does.`);
  if (!isPlaceGiven(given)) throw new Error(`${called}: a mask is what mask(picture, …), threshold or colorMask gave, a grid {width, height, data}, a box [left, top, right, bottom], an outline [[x, y], [x, y], [x, y], …] or a thing that was cut out of the picture; this is ${shownGiven(given)}.`);
  if (isOutline(given)) checkPoints(given, called);
  return maskOf(photo, isPictureLike(given) ? checkedPicture(given) : given);
}
/** A mask from what a program hands over as one: a mask, a grid with one number for each pixel, or a picture, of which what is painted counts. */
export function maskGiven(value: unknown, called: string): Mask {
  if (value instanceof Mask) return value;
  const cover = asCover(value);
  if (cover) return new Mask(blankPicture(cover.width, cover.height), cover.data);
  if (!isPictureLike(value)) throw new Error(`${called} takes a mask, as mask(picture, …), threshold and colorMask give one, a grid {width, height, data} with one number for each pixel, or a picture, of which it takes what is painted; this is ${shownGiven(value)}.${isList(value) ? ' mask(picture, place) makes a mask of a box or an outline.' : ''}`);
  const photo = checkedPicture(value), { data } = photo, alpha = new Uint8Array(photo.width * photo.height);
  for (let p = 0; p < alpha.length; p += 1) alpha[p] = data[p * 4 + 3]!;
  return new Mask(photo, alpha);
}

/** What limits a measure, as against the options of a call. */
const isLimit = (value: unknown): boolean => value instanceof Mask || isList(value) || (isRecord(value) && !isThenable(value) && ('data' in value || boxIn(value) !== null));
function limitIn(photo: Picture, given: unknown, usage: string): Mask | null {
  const limit = isLimit(given) ? given : optionsGiven(given, ['mask'], usage).mask;
  return limit === undefined || limit === null ? null : maskInPhoto(photo, limit, nameOf(usage));
}
function limitedGiven(picture: PictureGiven, given: unknown, usage: string): { readonly photo: Picture; readonly limit: Mask | null } {
  const photo = checkedPicture(picture as Picture);
  return { photo, limit: limitIn(photo, given, usage) };
}
const nothingThere = (usage: string, isLimited: boolean): Error => new Error(`${nameOf(usage)}: nothing is painted ${isLimited ? 'under that mask' : 'in this picture'}, so there is nothing to measure. ${isLimited ? 'count(mask) says how many pixels a mask holds' : 'bounds(picture) says where a picture is painted'}: look there first.`);

interface Channels { readonly weight: number; readonly red: Float64Array; readonly green: Float64Array; readonly blue: Float64Array }
/** How much there is of each value of red, green and blue. A pixel counts by its cover, times the limit's where there is one; only the limit's own place is walked. */
function channelsIn({ data, width }: Picture, limit: Mask | null): Channels {
  const red = new Float64Array(256), green = new Float64Array(256), blue = new Float64Array(256);
  let weight = 0;
  if (!limit) {
    for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]!; if (a === 0) continue; red[data[at]!]! += a; green[data[at + 1]!]! += a; blue[data[at + 2]!]! += a; weight += a; }
    return { weight, red, green, blue };
  }
  const { bottom, left, right, top } = limit.box, cover = limit.data;
  for (let y = top; y < bottom; y += 1) for (let x = left, p = y * width + left; x < right; x += 1, p += 1) {
    const at = p * 4, a = data[at + 3]! * cover[p]!;
    if (a === 0) continue;
    red[data[at]!]! += a; green[data[at + 1]!]! += a; blue[data[at + 2]!]! += a; weight += a;
  }
  return { weight, red, green, blue };
}
/** The value below which `share` of the weight lies: of a sorted list the one at that share of its length, as `colorsIn` reads the light of a picture. */
function binAt(bins: Float64Array, weight: number, share: number): number {
  const wanted = weight * share;
  let sum = 0, last = 0;
  for (let bin = 0; bin < bins.length; bin += 1) { if (bins[bin] === 0) continue; sum += bins[bin]!; if (sum > wanted) return bin; last = bin; }
  return last;
}
const meanOf = (bins: Float64Array, weight: number): number => { let sum = 0; for (let bin = 1; bin < bins.length; bin += 1) sum += bin * bins[bin]!; return sum / weight; };

/** A step of light is a sixteenth of a byte. */
const STEP = 10_000 / 16;
interface Lights { readonly weight: number; readonly bins: Float64Array; readonly least: number; readonly most: number; readonly mean: Numbers }
/** The light of each pixel in steps; the darkest and the lightest as they are, in ten thousandths of a byte; and the mean color. */
function lightsIn({ data, width }: Picture, limit: Mask | null): Lights {
  const bins = new Float64Array(WHITE / STEP + 1), cover = limit?.data, { bottom, left, right, top } = limit?.box ?? { left: 0, top: 0, right: width, bottom: data.length / 4 / width };
  let weight = 0, least = Infinity, most = -Infinity, red = 0, green = 0, blue = 0;
  for (let y = top; y < bottom; y += 1) for (let x = left, p = y * width + left; x < right; x += 1, p += 1) {
    const at = p * 4, a = cover ? data[at + 3]! * cover[p]! : data[at + 3]!;
    if (a === 0) continue;
    const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!, light = lightIn10k(r, g, b);
    bins[Math.round(light / STEP)]! += a; weight += a; red += r * a; green += g * a; blue += b * a;
    if (light < least) least = light;
    if (light > most) most = light;
  }
  return { weight, bins, least, most, mean: [red / weight, green / weight, blue / weight] };
}
/** From 0 to 1. A step is coarser than the light of a pixel itself, so what a step says is held within the darkest and the lightest one. */
const lightAt = ({ bins, least, most, weight }: Lights, share: number): number => (share <= 0 ? least : share >= 1 ? most : Math.min(most, Math.max(least, binAt(bins, weight, share) * STEP))) / WHITE;

/** The mean color of a picture as '#rrggbb': of all that is painted in it, or only of what lies under `mask`. */
function averageColor(picture: PictureGiven, mask?: unknown): string {
  const usage = 'averageColor(picture, mask)', { limit, photo } = limitedGiven(picture, mask, usage);
  if (!limit) { const { color } = measure(photo); if (color === null) throw nothingThere(usage, false); return color; }
  const { blue, green, red, weight } = channelsIn(photo, limit);
  if (!weight) throw nothingThere(usage, true);
  return colorText([meanOf(red, weight), meanOf(green, weight), meanOf(blue, weight)]);
}

/** The typical color of a picture as '#rrggbb', the middle value of its red, of its green and of its blue, which a shine or a shadow does not move; only under `mask` if one is given. */
function medianColor(picture: PictureGiven, mask?: unknown): string {
  const usage = 'medianColor(picture, mask)', { limit, photo } = limitedGiven(picture, mask, usage), { blue, green, red, weight } = channelsIn(photo, limit);
  if (!weight) throw nothingThere(usage, limit !== null);
  return colorText([binAt(red, weight, 0.5), binAt(green, weight, 0.5), binAt(blue, weight, 0.5)]);
}

export interface MainColor { /** The middle of it, in all its light and shade. */ readonly color: string; readonly name: string; /** Of all that is painted whole, 0 to 1. */ readonly share: number }
/** The kit tells a picture in so many colors at most (`tonesIn` in colorsIn.ts). */
const MOST_COLORS = 6;
type LabNumbers = readonly [number, number, number];
const labNumbers = ([r, g, b]: Rgb): LabNumbers => { const { a, b: blue, l } = srgb8ToLab(r, g, b); return [l, a, blue]; };
/** Farther apart than this by `colorDistance`, two main colors are two, whatever lies between them. */
const UNLIKE = 20;
/** Nearer than this an eye that sees them one after the other takes them for the same color. */
const ALIKE = 10;
/** Nearer ones are shades of one color where the picture runs on from one to the other, and two where hardly a pixel lies between them: looked at in so many steps, no farther beside the way than that share of it, and it is a gap where a step has less than this of what the smaller one has. */
const WAY = 8, BESIDE = 1 / 3, GAP = 0.1;
function isRunOn(all: readonly LabNumbers[], one: LabNumbers, other: LabNumbers): boolean {
  const way = other.map((value, c) => value - one[c]!), long = way.reduce((sum, value) => sum + value * value, 0), steps = new Float64Array(WAY + 1);
  if (!long) return true;
  for (const lab of all) {
    const off = lab.map((value, c) => value - one[c]!), at = off.reduce((sum, value, c) => sum + value * way[c]!, 0) / long, step = Math.round(at * WAY);
    if (step >= 0 && step <= WAY && off.reduce((sum, value, c) => sum + (value - at * way[c]!) ** 2, 0) <= long * BESIDE * BESIDE) steps[step]! += 1;
  }
  return Math.min(...steps.subarray(2, WAY - 1)) >= GAP * Math.min(steps[0]! + steps[1]!, steps[WAY - 1]! + steps[WAY]!);
}
const FEW_PIXELS = 4;
/** The part of a picture under a limit, clear wherever the limit does not cover it. */
function underLimit(photo: Picture, limit: Mask): Picture | null {
  const { bottom, left, right, top } = limit.box;
  if (right <= left) return null;
  const part = cut({ ...photo, left: 0, top: 0 }, { left, top, right, bottom }), { data } = part, cover = limit.data;
  for (let y = top, at = 3; y < bottom; y += 1) for (let x = left, p = y * photo.width + left; x < right; x += 1, p += 1, at += 4) data[at] = data[at]! * cover[p]! / 255;
  return part;
}
/** Up to `many` main colors of a picture (5 if none is given, 6 at most) as [{color, name, share}], the largest first, each color in all its light and shade, and a thing of another color than its ground beside that ground however near the two are; only under `mask` if one is given. */
function dominantColors(picture: PictureGiven, many?: unknown, mask?: unknown): MainColor[] {
  const usage = 'dominantColors(picture, 5, mask)', photo = checkedPicture(picture as Picture);
  const how = typeof many === 'number' || many === undefined || many === null ? { many: many ?? undefined, mask } : isLimit(many) ? { many: undefined, mask: many } : optionsGiven(many, ['many', 'mask'], usage);
  const most = wholeGiven(how.many ?? 5, 1, MOST_COLORS, 'many', `A picture is told in ${MOST_COLORS.toString()} main colors at most.`), limit = limitIn(photo, how.mask ?? mask, usage), from = limit ? underLimit(photo, limit) : photo;
  // The kit tells no color from three pixels or fewer: counted several times they are enough, and their shares stay.
  const some = from ? samplesOf(from) : [], labs = some.map(labNumbers), kept: { tone: Rgb; share: number }[] = [];
  for (const { share, tone } of tonesIn(some.length < FEW_PIXELS ? Array.from({ length: FEW_PIXELS }, () => some).flat() : some)) {
    const like = kept.find((one) => colorDistance(one.tone, tone) < ALIKE || colorDistance(one.tone, tone) < UNLIKE && isRunOn(labs, labNumbers(one.tone), labNumbers(tone)));
    if (like) like.share += share; else kept.push({ tone, share });
  }
  return kept.sort((one, other) => other.share - one.share).slice(0, most).map(({ share, tone }) => ({ color: colorText(tone), name: everydayName(tone), share: Math.round(share * 100) / 100 }));
}

/** How light a picture is, from 0 for black to 1 for white: the mean lightness of all that is painted in it, or only of what lies under `mask`. */
function brightness(picture: PictureGiven, mask?: unknown): number {
  const usage = 'brightness(picture, mask)', { limit, photo } = limitedGiven(picture, mask, usage), { blue, green, red, weight } = channelsIn(photo, limit);
  if (!weight) throw nothingThere(usage, limit !== null);
  return lightIn10k(meanOf(red, weight), meanOf(green, weight), meanOf(blue, weight)) / WHITE;
}

/** The side of the squares in which sharpness is read, the smallest that still tells it, and how many of them are read: as Ask reads a photo (photoSoftnessSquares.ts, photoBlurTrial.ts). */
const SQUARE = 256, LEAST_SQUARE = 16, SEEN = 6;
/** Every so manieth pixel of a square says how strong its edges are. */
const EVERY = 4;
/** The reading says nothing of fewer than so many places where a line crosses an edge, and a small picture of clean shapes has fewer. Read several times over, its few count as many, and what they say is the same: so often that one is enough, as long as no more than so many pixels are read for it, and a few times at least. */
const ASKED = 60, MOST_READ = 4_000_000, FEW_TIMES = 8;
/** The squares Ask itself would read: those with the strongest edges in a small copy of the picture. */
function squaresOfWhole(photo: Picture): Box[] {
  const { height, width } = photo, small = Math.max(width, height) > SMALL_EDGE ? resize(photo, width >= height ? { width: SMALL_EDGE } : { height: SMALL_EDGE }) : photo;
  return chooseParts({ width, height }, small).strongest.slice(0, SEEN).map(({ h, w, x, y }) => ({ left: x, top: y, right: x + w, bottom: y + h }));
}
/**
 * Where something is clear or lies outside the limit, only squares that lie wholly inside are read: the rim of the limit itself would be taken for the
 * crispest edge. Few large squares fit into a round thing, so smaller ones are tried as well, as many of them as hold what the large ones would, and the
 * size is taken of which the most is read.
 */
function squaresInside({ data, height, width }: Picture, cover: Uint8Array | null, usage: string): Box[] {
  const inside = new Uint8Array(width * height);
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    if (data[p * 4 + 3]! < HALF || (cover && cover[p]! < HALF)) continue;
    inside[p] = 1;
    if (x < left) left = x;
    if (x >= right) right = x + 1;
    if (y < top) top = y;
    bottom = y + 1;
  }
  if (right <= left) throw nothingThere(usage, cover !== null);
  const isInside = (x: number, y: number, side: number): boolean => { for (let v = y; v < y + side; v += 1) for (let p = v * width + x, end = p + side; p < end; p += 1) if (!inside[p]) return false; return true; };
  const strength = (x: number, y: number, side: number): number => {
    let sum = 0;
    for (let v = y; v < y + side - 1; v += EVERY) for (let u = x, at = (v * width + x) * 4 + 1; u < x + side - 1; u += EVERY, at += EVERY * 4) { const step = Math.max(Math.abs(data[at + 4]! - data[at]!), Math.abs(data[at + width * 4]! - data[at]!)); sum += step * step; }
    return sum;
  };
  let chosen: Box[] = [], read = 0;
  for (let side = Math.min(SQUARE, right - left, bottom - top); side >= LEAST_SQUARE; side >>= 1) {
    const found: { readonly box: Box; readonly strength: number }[] = [], most = Math.floor(SEEN * SQUARE * SQUARE / (side * side));
    for (let y = top; y + side <= bottom; y += side) for (let x = left; x + side <= right; x += side) if (isInside(x, y, side)) found.push({ box: { left: x, top: y, right: x + side, bottom: y + side }, strength: strength(x, y, side) });
    const area = Math.min(found.length, most) * side * side;
    if (area > read) { read = area; chosen = found.sort((one, other) => other.strength - one.strength).slice(0, most).map(({ box }) => box); }
    if (found.length >= most) break;
  }
  if (!chosen.length) throw new Error(`${nameOf(usage)}: what is to be measured is too thin: no square of ${LEAST_SQUARE.toString()} pixels lies wholly in it. Give a wider mask, as grow(mask, ${LEAST_SQUARE.toString()}) makes one, or measure the whole picture.`);
  return chosen;
}
/** How crisp the sharpest edges and the fine detail of a picture are, 0 to 1, as the share of a whole edge that its steepest step from one pixel to the next makes: about 0.2 is soft, like a photo out of focus or moved, where an edge takes five pixels, about 0.6 is crisp, like a sharp photo at its own size, and 0 is a picture without an edge; only under `mask` if one is given. */
function sharpness(picture: PictureGiven, mask?: unknown): number {
  const usage = 'sharpness(picture, mask)', { limit, photo } = limitedGiven(picture, mask, usage), { data, height, width } = photo, cover = limit?.data ?? null, own = { ...photo, left: 0, top: 0 };
  let isWhole = true;
  for (let p = 0; p < width * height && isWhole; p += 1) isWhole = data[p * 4 + 3]! >= HALF && (!cover || cover[p]! >= HALF);
  const parts = (isWhole ? squaresOfWhole(own) : squaresInside(own, cover, usage)).map((box) => cut(own, box)), pixels = parts.reduce((sum, part) => sum + part.width * part.height, 0);
  return readPhotoSharpness(parts) ?? readPhotoSharpness(Array.from({ length: Math.max(FEW_TIMES, Math.min(ASKED, Math.floor(MOST_READ / pixels))) }, () => parts).flat()) ?? 0;
}

/** So near, in degrees, a line agrees with the angle of all edges together. */
const AGREES = 1;
/** The degrees clockwise by which the long straight lines of a picture lean from level or upright, and 0 where it has none: turned by the opposite, it stands straight; a whole photo is read up to a lean of about 10 degrees, a thing that was cut out square up to 45. */
function tilt(picture: PictureGiven): number {
  const photo = checkedPicture(picture as Picture), { data, height, width } = photo, angle = -levelAngle(photo, 0) || 0;
  // The kit always names the angle at which edges come together best, and those of a shoe do so somewhere too: in a whole photo one long line, or the middle of two that lean apart, has to say the same.
  if (!angle || [0, width - 1, (height - 1) * width, height * width - 1].some((p) => data[p * 4 + 3] !== 255)) return angle;
  const leans = SEEING.lines(photo).map((line) => line.angle - Math.round(line.angle / 90) * 90);
  return leans.some((one, n) => leans.some((other, m) => m >= n && Math.abs((one + other) / 2 - angle) <= AGREES)) ? angle : 0;
}

/** Of the shorter side: so wide is the frame along the edges when no width is given. */
const FRAME = 0.02;
/** As near as the kit's `color` step takes a color for the same. */
const ABOUT = 12;
/** The color along the four edges of a picture as {color, even}: `color` is the typical one, '#rrggbb', in a frame `width` pixels wide (2 % of the shorter side if none is given), and `even` the share of that frame that has about that color, 0 to 1. */
function borderColor(picture: PictureGiven, width?: unknown): { color: string; even: number } {
  const usage = 'borderColor(picture, 12)', photo = checkedPicture(picture as Picture), { data, height, width: wide } = photo, least = Math.min(wide, height), given = numberGiven(width, 'width', usage);
  const by = given === undefined ? Math.max(1, Math.round(least * FRAME)) : Math.round(inRange(given, 1, Math.max(1, Math.ceil(least / 2)), 'width', 'It is how wide the frame along the edges is, in pixels.'));
  const red = new Float64Array(256), green = new Float64Array(256), blue = new Float64Array(256), inner = Math.max(by, wide - by);
  const frame = (take: (at: number, a: number) => void): void => {
    for (let y = 0; y < height; y += 1) {
      const isAcross = y < by || y >= height - by;
      for (let x = 0; x < wide; x += 1) { if (!isAcross && x === by) x = inner; if (x >= wide) break; const at = (y * wide + x) * 4, a = data[at + 3]!; if (a) take(at, a); }
    }
  };
  let weight = 0, alike = 0;
  frame((at, a) => { red[data[at]!]! += a; green[data[at + 1]!]! += a; blue[data[at + 2]!]! += a; weight += a; });
  if (!weight) throw new Error('borderColor: the edges of this picture are clear, so they have no color. bounds(picture) says where it is painted: cut it to that first.');
  const color: Rgb = [binAt(red, weight, 0.5), binAt(green, weight, 0.5), binAt(blue, weight, 0.5)], near = aboutColor(color, ABOUT);
  frame((at, a) => { alike += near(data[at]!, data[at + 1]!, data[at + 2]!) * a; });
  return { color: colorText(color), even: alike / (255 * weight) };
}

/** A whole number of percents is what most write for it. */
const shareGiven = (given: unknown): number => (typeof given === 'number' && given > 1 && given <= 100 ? given / 100 : inRange(given, 0, 1, 'share', 'It is a share of the pixels: 0.5 is the middle one, 0.95 nearly the lightest; a number above 1 is read as a percent.'));
/** The lightness, 0 to 1, below which `share` of the pixels of a picture lie, 0.5 being the middle one; of a mask its value instead; only under `mask` if one is given. */
function percentile(of: PictureGiven | Mask, share?: unknown, mask?: unknown): number {
  const usage = 'percentile(picture, 0.5, mask)', how = typeof share === 'number' || share === undefined || share === null ? { share: share ?? undefined, mask } : optionsGiven(share, ['share', 'mask'], usage), part = shareGiven(how.share);
  if (!isMaskGiven(of)) {
    const photo = checkedPicture(of as Picture), limit = limitIn(photo, how.mask ?? mask, usage), lights = lightsIn(photo, limit);
    if (!lights.weight) throw nothingThere(usage, limit !== null);
    return lightAt(lights, part);
  }
  const whole = maskGiven(of, 'percentile'), { data } = whole, limit = limitIn(photoOfMask(whole), how.mask ?? mask, usage)?.data ?? null, bins = new Float64Array(256);
  let weight = 0;
  for (let p = 0; p < data.length; p += 1) { const much = limit ? limit[p]! : 1; bins[data[p]!]! += much; weight += much; }
  if (!weight) throw nothingThere(usage, true);
  return binAt(bins, weight, part) / 255;
}

/** The lightness of a picture in numbers from 0 to 1, {min, max, mean, median}, with `color`, its mean color as '#rrggbb'; only under `mask` if one is given. */
function stats(picture: PictureGiven, mask?: unknown): { min: number; max: number; mean: number; median: number; color: string } {
  const usage = 'stats(picture, mask)', { limit, photo } = limitedGiven(picture, mask, usage), lights = lightsIn(photo, limit), [r, g, b] = lights.mean;
  if (!lights.weight) throw nothingThere(usage, limit !== null);
  return { min: lightAt(lights, 0), max: lightAt(lights, 1), mean: lightIn10k(r, g, b) / WHITE, median: lightAt(lights, 0.5), color: colorText(lights.mean) };
}

/** How unlike two colors look to a person, by CIEDE2000: 0 is the same, about 2 is just seen, and 100 is as far apart as black and white. */
function colorDistance(one: ColorGiven, other: ColorGiven): number {
  const [r, g, b] = rgbGiven(one), [u, v, w] = rgbGiven(other);
  return deltaE2000Lab(srgb8ToLab(r, g, b), srgb8ToLab(u, v, w));
}

/** Three numbers one after the other are taken for a color, too: that is how most write `rgbToHex`. */
const colorOf = (color: unknown, green: unknown, blue: unknown): Rgb => rgbGiven(typeof color === 'number' ? [color, green, blue] : color);
/** A color that is written '#rrggbb', '#rgb' or [r, g, b], as its three numbers [r, g, b] from 0 to 255. */
function hex(color: ColorGiven | number, green?: number, blue?: number): Numbers {
  const [r, g, b] = colorOf(color, green, blue);
  return [Math.round(r), Math.round(g), Math.round(b)];
}

/** Three numbers [r, g, b] from 0 to 255 as the color '#rrggbb'. */
function toHex(rgb: ColorGiven | number, green?: number, blue?: number): string {
  return colorText(hex(rgb, green, blue));
}

/** A color as [L, a, b]: L is its lightness from 0 to 100, a runs from green to red and b from blue to yellow (CIE L*a*b*, daylight white). */
function toLab(color: ColorGiven | number, green?: number, blue?: number): Numbers {
  const [r, g, b] = colorOf(color, green, blue), lab = srgb8ToLab(r, g, b);
  return [lab.l, lab.a, lab.b];
}

/** Two pixels as they are seen: what is clear in both differs in nothing, and a color counts for as much as it covers. */
function isApart(one: Uint8ClampedArray, other: Uint8ClampedArray, at: number, apart: number): boolean {
  const a = one[at + 3]!, b = other[at + 3]!;
  if (Math.abs(a - b) > apart) return true;
  if (a === 255 && b === 255) return Math.abs(one[at]! - other[at]!) > apart || Math.abs(one[at + 1]! - other[at + 1]!) > apart || Math.abs(one[at + 2]! - other[at + 2]!) > apart;
  const most = apart * 255;
  return Math.abs(one[at]! * a - other[at]! * b) > most || Math.abs(one[at + 1]! * a - other[at + 1]! * b) > most || Math.abs(one[at + 2]! * a - other[at + 2]! * b) > most;
}
/** Four bytes at a time say that two pixels are the same. Bytes that came with a message may start anywhere, and are then read one by one. */
const wordsOf = ({ data }: Picture): Uint32Array | null => (data.byteOffset % 4 ? null : new Uint32Array(data.buffer, data.byteOffset, data.length >> 2));
const apartGiven = (given: unknown, usage: string): number => inRange(numberGiven(given, 'apart', usage) ?? 8, 0, 255, 'apart', 'It is how far a byte of red, green, blue or cover may differ and still count as the same.');

/** Where two pictures of one size differ by more than `apart` (8 if none is given) in a byte of red, green, blue or cover, as {share, box, mask}: the share of such pixels from 0 to 1, the box around them, null when there are none, and a mask of them. */
function difference(one: PictureGiven, other: PictureGiven, apart?: unknown): { share: number; box: Box | null; mask: Mask } {
  const first = checkedPicture(one as Picture), second = checkedPicture(other as Picture), far = apartGiven(apart, 'difference(one, other, 8)'), { height, width } = first;
  if (second.width !== width || second.height !== height) throw new Error(`difference: the pictures are ${width.toString()} by ${height.toString()} and ${second.width.toString()} by ${second.height.toString()} pixels, and only pictures of one size are laid over each other. resize(other, {width: ${width.toString()}, height: ${height.toString()}, fit: 'stretch'}) gives it that size.`);
  const cover = new Uint8Array(width * height), words = wordsOf(first), others = wordsOf(second);
  let count = 0, left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    if ((words && others && words[p] === others[p]) || !isApart(first.data, second.data, p * 4, far)) continue;
    cover[p] = 255; count += 1;
    if (x < left) left = x;
    if (x >= right) right = x + 1;
    if (y < top) top = y;
    bottom = y + 1;
  }
  return { share: count / Math.max(1, width * height), box: count ? { left, top, right, bottom } : null, mask: new Mask(first, cover) };
}

/** True when two pictures differ nowhere by more than `apart` (8 if none is given) in a byte of red, green, blue or cover; false also when they are not of one size. */
function same(one: PictureGiven, other: PictureGiven, apart?: unknown): boolean {
  const first = checkedPicture(one as Picture), second = checkedPicture(other as Picture), far = apartGiven(apart, 'same(one, other, 8)'), words = wordsOf(first), others = wordsOf(second);
  if (second.width !== first.width || second.height !== first.height) return false;
  for (let p = 0; p < first.width * first.height; p += 1) if (!(words && others && words[p] === others[p]) && isApart(first.data, second.data, p * 4, far)) return false;
  return true;
}

export const MEASURES = { averageColor, medianColor, dominantColors, brightness, sharpness, tilt, borderColor, percentile, stats, colorDistance, hex, toHex, toLab, difference, same } as const;
export const MEASURES_ALSO = {
  mean: 'averageColor', meanColor: 'averageColor', average: 'averageColor', palette: 'dominantColors', dominantColor: 'dominantColors', mainColors: 'dominantColors', lightness: 'brightness', focus: 'sharpness',
  horizonAngle: 'tilt', skew: 'tilt', dominantLineAngle: 'tilt', edgeColor: 'borderColor', backgroundColor: 'borderColor', quantile: 'percentile', deltaE: 'colorDistance', colorDiff: 'colorDistance',
  rgb: 'hex', fromHex: 'hex', parseColor: 'hex', rgbToHex: 'toHex', rgbToLab: 'toLab', lab: 'toLab', diff: 'difference', compare: 'difference', equal: 'same',
} as const satisfies Readonly<Record<string, keyof typeof MEASURES>>;
