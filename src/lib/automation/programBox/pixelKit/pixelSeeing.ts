/**
 * Seeing by code: what a program measures of a picture before it decides. Places count the picture's own pixels from its upper left corner, and a
 * pixel reaches from its place to the next whole number, so its middle lies at a half.
 */
import { onPlain } from '@/lib/automation/programBox/kit/clearGround';
import { smallCopyOf } from '@/lib/automation/programBox/kit/doubles';
import { fieldThrough, lightOf as lightIn, type Cells } from '@/lib/automation/programBox/kit/evenField';
import { tintOf } from '@/lib/automation/programBox/kit/evenLight';
import { asCover, isCoverGrid } from '@/lib/automation/programBox/kit/grids';
import { Calm } from '@/lib/automation/programBox/kit/lettering/place';
import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import { HALF } from '@/lib/automation/programBox/kit/maskPixels';
import { checkedPicture, colorText, inRange, type Box, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { boxIn, isOutline } from '@/lib/automation/programBox/kit/places';
import { outlineAngle } from '@/lib/automation/programBox/kit/outlineAngle';
import { noiseOf } from '@/lib/automation/programBox/kit/surface';
import { SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';
import { boxBlurExtrapolated } from '@/lib/pixelOps/scalarFieldFilter';

import { readHow } from './pixelFilters';

interface Cover { readonly width: number; readonly height: number; readonly data: Uint8Array }
type Spot = [number, number];

/** From here up all of red, green and blue are burnt out to white, and from here down sunk in black: as the last look at a result counts them, and as `fixLight` takes a place for pure white. */
const BURNT = 252, SUNK = 6;
/** The light of a color, 0 to 255, in whole shares of 256 so that a gray is its own number. */
const lightOf = (r: number, g: number, b: number): number => (54 * r + 183 * g + 19 * b) / 256;
const rounded = (value: number, digits: number): number => { const by = 10 ** digits; return Math.round(value * by) / by + 0; };

function said(value: unknown): string {
  if (value instanceof Mask) return 'a mask';
  if (Array.isArray(value)) return `the list [${value.slice(0, 4).map(String).join(', ')}${value.length > 4 ? ', …' : ''}]`;
  if (typeof value === 'string') return `the text “${value.slice(0, 40)}”`;
  if (typeof value === 'object' && value !== null) return 'data' in value ? (value as { data?: ArrayLike<number> }).data instanceof Uint8ClampedArray ? 'a picture' : 'a grid whose data does not fit its width and height' : `{${Object.keys(value).slice(0, 4).join(', ')}}`;
  return String(value);
}

function pictureIn(picture: unknown, call: string): Picture {
  const of = checkedPicture(picture as Picture);
  if (!of.width || !of.height) throw new Error(`${call}: this picture is empty, so there is nothing to see in it. Give one that has a width and a height.`);
  return of;
}

function optionsIn(how: unknown, names: readonly string[], call: string): Record<string, unknown> {
  if (how === undefined || how === null) return {};
  if (typeof how !== 'object' || Array.isArray(how) || how instanceof Mask || 'data' in how) throw new Error(`${call} takes its options in braces, like {${names[0]!}: …}, not ${said(how)}.`);
  const odd = Object.keys(how).find((name) => !names.includes(name));
  if (odd !== undefined) throw new Error(`${call} has no option “${odd}”. It has: ${names.join(', ')}.`);
  return how as Record<string, unknown>;
}

/** The cover of a place in a picture, in whatever form the kit takes a place; null when none was named. */
function coverOn(of: Picture, mask: unknown, call: string): Uint8Array | null {
  if (mask === undefined || mask === null) return null;
  if ((mask instanceof Mask || isCoverGrid(mask)) && ((mask as Cover).width !== of.width || (mask as Cover).height !== of.height)) throw new Error(`${call}: this mask is ${(mask as Cover).width.toString()} by ${(mask as Cover).height.toString()} pixels and the picture ${of.width.toString()} by ${of.height.toString()}. A mask belongs to the picture it was made of: make it of this picture, or bring both to one size first.`);
  return maskOf(of, mask).data;
}

function coverAlone(mask: unknown, call: string): Cover {
  const own = mask instanceof Mask ? mask : asCover(mask);
  if (!own) throw new Error(`${call} takes a mask, or a grid {width, height, data} with one number for each pixel, not ${said(mask)}.`);
  return own;
}

const nothingThere = (call: string): Error => new Error(`${call}: nothing of the picture is painted there, so there is nothing to measure. Give a mask that covers a part of it, or leave the mask out for all of it.`);

function boxWithin(of: Picture, box: unknown, call: string): Box {
  const four = boxIn(box);
  if (!four) throw new Error(`${call} takes a box as {left, top, right, bottom} or [left, top, right, bottom], in pixels of the picture, not ${said(box)}.`);
  const left = Math.max(0, four[0]!), top = Math.max(0, four[1]!), right = Math.min(of.width, four[2]!), bottom = Math.min(of.height, four[3]!);
  if (!(right > left && bottom > top)) throw new Error(`${call}: the box [${four.join(', ')}] holds nothing of this picture, which is ${of.width.toString()} by ${of.height.toString()} pixels. Places count its own pixels from its upper left corner, left before right and top before bottom.`);
  return { left, top, right, bottom };
}

/** The color between the pixels at a place given in shares of the picture, as [r, g, b, a]: x from 0 at its left edge to 1 at its right, y from 0 at its top to 1 at its bottom, so that a rule can take its color from a picture of any size. */
function colorAt(picture: Picture, x: number, y: number): [number, number, number, number] {
  const { data, height, width } = pictureIn(picture, 'colorAt(picture, x, y)');
  const u = Math.min(width - 1, Math.max(0, inRange(x, 0, 1, 'colorAt(picture, x, y): x', 'It is a share of the width, no pixel: divide a place by the width of its picture.') * width - 0.5));
  const v = Math.min(height - 1, Math.max(0, inRange(y, 0, 1, 'colorAt(picture, x, y): y', 'It is a share of the height, no pixel: divide a place by the height of its picture.') * height - 0.5));
  const left = Math.floor(u), top = Math.floor(v), right = Math.min(width - 1, left + 1), bottom = Math.min(height - 1, top + 1), across = u - left, down = v - top;
  let all = 0, r = 0, g = 0, b = 0;
  for (let n = 0; n < 4; n += 1) {
    const at = ((n < 2 ? top : bottom) * width + (n % 2 ? right : left)) * 4, share = (n % 2 ? across : 1 - across) * (n < 2 ? 1 - down : down) * data[at + 3]!;
    all += share; r += data[at]! * share; g += data[at + 1]! * share; b += data[at + 2]! * share;
  }
  return all > 0 ? [Math.round(r / all), Math.round(g / all), Math.round(b / all), Math.round(all)] : [0, 0, 0, 0];
}

/**
 * How much is going on in a box, by what `write` weighs when it looks for free ground (kit/lettering/place.ts): how restless it is, how far its light
 * goes apart, and what stands out of the photo there, in the same shares. At BUSY it is half way from calm to busy.
 */
const UNEVEN = 0.32, STANDS_OUT = 3.2, BUSY = 0.1;
const goingOn = (calm: Calm, box: Box): number => { const { over, rough, uneven } = calm.at(box); return rough + UNEVEN * uneven + STANDS_OUT * over; };

/** A box larger than this share of the longer side holds several things, and light that differs between them is nothing going on in any: so it is looked at in parts no larger than that. */
const PART = 0.125;
/** How much is going on in a picture, or in a box {left, top, right, bottom} of it, from 0 for an even ground to 1 for a busy one, in the mean of its parts, so that a plain ground around a thing counts as the calm it is: how restless it is, how far its light goes apart, and what stands out of the rest of the picture there; a bare wall is near 0.1, a carpet near 0.35, leaves or print over 0.5. */
function detail(picture: Picture, box?: Box | readonly number[], how?: undefined): number {
  readHow(how, [], 'detail(picture, box)');
  const call = 'detail(picture, box)', of = pictureIn(picture, call), calm = new Calm(onPlain(of).picture), whole = box === undefined ? { left: 0, top: 0, right: of.width, bottom: of.height } : boxWithin(of, box, call), side = Math.max(calm.cell, Math.max(of.width, of.height) * PART);
  const wide = whole.right - whole.left, high = whole.bottom - whole.top, across = Math.max(1, Math.round(wide / side)), down = Math.max(1, Math.round(high / side));
  let sum = 0;
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) { const going = goingOn(calm, { left: whole.left + wide * x / across, top: whole.top + high * y / down, right: whole.left + wide * (x + 1) / across, bottom: whole.top + high * (y + 1) / down }); sum += going / (going + BUSY); }
  return rounded(sum / (across * down), 3);
}

interface CalmestHow { /** What it must not touch: a mask, a box or a list of them. */ readonly keep?: unknown; readonly margin?: number; readonly corners?: boolean }
const CALMEST = 'calmest(picture, size, {keep, margin, corners})';

function sizeIn(size: unknown, { height, width }: Picture): readonly [number, number] {
  const wide = typeof size === 'number' ? size : (size as { width?: unknown } | null)?.width, high = typeof size === 'number' ? size : (size as { height?: unknown } | null)?.height;
  if (typeof wide !== 'number' || typeof high !== 'number') throw new Error(`${CALMEST}: size is {width, height} in pixels, or one number for a square, not ${said(size)}.`);
  return [Math.round(inRange(wide, 1, width, `${CALMEST}: the width of size`, 'It is in pixels of the picture, and no wider than it.')), Math.round(inRange(high, 1, height, `${CALMEST}: the height of size`, 'It is in pixels of the picture, and no higher than it.'))];
}

/** Whether a place is free of everything that is to be kept: boxes by their sides, masks by a sum over all pixels before a place, so that each place is asked at once. */
function freeOf(of: Picture, keep: unknown): (left: number, top: number, right: number, bottom: number) => boolean {
  const { height, width } = of, boxes: number[][] = [], covers: Uint8Array[] = [];
  const take = (one: unknown): void => {
    const box = boxIn(one);
    if (box) boxes.push(box);
    else if (Array.isArray(one) && !isOutline(one)) one.forEach(take);
    else if (one !== undefined && one !== null) covers.push(coverOn(of, one, `${CALMEST}: keep`)!);
  };
  take(keep);
  const line = width + 1, before = covers.length ? new Uint32Array(line * (height + 1)) : null;
  if (before) for (let y = 0, p = 0; y < height; y += 1) for (let x = 0, row = 0, to = (y + 1) * line + 1; x < width; x += 1, p += 1, to += 1) {
    for (const cover of covers) if (cover[p]! >= HALF) { row += 1; break; }
    before[to] = before[to - line]! + row;
  }
  return (left, top, right, bottom) => {
    if (boxes.some(([l, t, r, b]) => l! < right && left < r! && t! < bottom && top < b!)) return false;
    if (!before) return true;
    const l = Math.max(0, left), t = Math.max(0, top), r = Math.min(width, right), b = Math.min(height, bottom);
    return before[b * line + r]! - before[t * line + r]! - before[b * line + l]! + before[t * line + l]! === 0;
  };
}

/** Two places as calm as each other to half of what a bare wall has are one to the eye, also where the light falls off a little toward a corner: the first of them is taken, the upper left one. And numbers that differ by less than TIE differ by nothing. */
const AS_CALM = 0.005, TIE = 1e-9;
const stepsBetween = (from: number, to: number, by: number): number[] => { const all = new Set<number>(); for (let at = from; at < to; at += by) all.add(Math.round(at)); all.add(to); return [...all]; };

/** The box of `size` ({width, height} in pixels, or one number for a square) where the least is going on, as {left, top, right, bottom}, the upper left one of several that are as calm: it touches nothing of `keep` (a mask, a box or a list of them), `margin` (0.03 of the shorter side) stays free around it to the edges of the picture and to what is kept, and with `corners: true` only the four corners are tried. */
function calmest(picture: Picture, size: number | { readonly width: number; readonly height: number }, how?: CalmestHow): Box {
  const of = pictureIn(picture, CALMEST), { height, width } = of, { corners = false, keep, margin = 0.03 } = optionsIn(how, ['keep', 'margin', 'corners'], CALMEST) as CalmestHow, [wide, high] = sizeIn(size, of);
  const room = Math.round(Math.min(width, height) * inRange(margin, 0, 0.45, `${CALMEST}: margin`, 'It is the room that stays free around the box, as a share of the shorter side of the picture.'));
  if (typeof corners !== 'boolean') throw new Error(`${CALMEST}: corners is true for the four corners alone, or false for any place, not ${said(corners)}.`);
  const fits = `a box of ${wide.toString()} by ${high.toString()} pixels with ${room.toString()} pixels of room around it`;
  if (wide + 2 * room > width || high + 2 * room > height) throw new Error(`${CALMEST}: ${fits} does not fit into this picture of ${width.toString()} by ${height.toString()}. Take a smaller size or a smaller margin.`);
  const isFree = freeOf(of, keep), calm = new Calm(onPlain(of).picture), right = width - room - wide, bottom = height - room - high;
  let best: Box | null = null, least = Infinity;
  for (const top of corners ? [room, bottom] : stepsBetween(room, bottom, calm.cell)) for (const left of corners ? [room, right] : stepsBetween(room, right, calm.cell)) {
    if (!isFree(left - room, top - room, left + wide + room, top + high + room)) continue;
    const box = { left, top, right: left + wide, bottom: top + high }, going = goingOn(calm, box);
    if (going < least - AS_CALM) { least = going; best = box; }
  }
  if (!best) throw new Error(`${CALMEST}: ${fits} is free of what is to be kept ${corners ? 'in no corner' : 'nowhere'}. Take a smaller size or a smaller margin${corners ? ', or leave corners out, and any place is tried' : ''}, or keep less.`);
  return best;
}

/** One of red, green and blue of each pixel, and what is clear below black, as in `lightsOf`. */
function channelOf({ data, height, width }: Picture, c: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let p = 0, at = c, solid = 3; p < out.length; p += 1, at += 4, solid += 4) { const a = data[solid]!; out[p] = a === 255 ? data[at]! : (data[at]! * a - 255 * (255 - a)) / 255; }
  return out;
}
/** The light of each pixel, 0 to 255; what is clear lies below black, so that the outline of a thing that was cut out is an edge whatever its color. */
function lightsOf({ data, height, width }: Picture): Float32Array {
  const out = new Float32Array(width * height);
  for (let p = 0, at = 0; p < out.length; p += 1, at += 4) { const a = data[at + 3]!, light = lightOf(data[at]!, data[at + 1]!, data[at + 2]!); out[p] = a === 255 ? light : (light * a - 255 * (255 - a)) / 255; }
  return out;
}

/** A mask of how strong an edge runs through each pixel, of light or of color, up to 255 for a hard step from black to white, whatever `soft` is: the outline of a thing in a photo has 60 to 200, so threshold(edges(picture), 0.2) keeps the clear ones; `soft` (1) is how many pixels the picture is softened by before, so that grain is no edge, and 0 takes every pixel as it is. */
function edges(picture: Picture, how?: { readonly soft?: number }): Mask {
  const call = 'edges(picture, {soft})', of = pictureIn(picture, call), { height, width } = of, { soft = 1 } = optionsIn(how, ['soft'], call) as { soft?: number };
  if (!Number.isInteger(soft)) throw new Error(`${call}: soft is a whole number of pixels from 0 to 50, not ${said(soft)}. 0 takes every pixel as it is, 1 softens grain away first.`);
  inRange(soft, 0, 50, `${call}: soft`, 'It is a number of pixels.');
  // Softened twice by a box, a step has this much of its height left from one side of a pixel to the other.
  const left = (4 * soft + 1) / (2 * soft + 1) ** 2, out = new Uint8Array(width * height);
  for (let c = 0; c < 3; c += 1) for (let y = 0, p = 0, sharp = channelOf(of, c), light = soft ? boxBlurExtrapolated(boxBlurExtrapolated(sharp, width, height, soft), width, height, soft) : sharp; y < height; y += 1) {
    const up = Math.max(0, y - 1) * width, row = y * width, down = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x += 1, p += 1) {
      const l = x ? x - 1 : 0, r = x < width - 1 ? x + 1 : x;
      const across = light[up + r]! + 2 * light[row + r]! + light[down + r]! - light[up + l]! - 2 * light[row + l]! - light[down + l]!, along = light[down + l]! + 2 * light[down + x]! + light[down + r]! - light[up + l]! - 2 * light[up + x]! - light[up + r]!;
      const strong = Math.min(255, Math.sqrt(across * across + along * along) / 4 / left + 0.5) | 0;
      if (strong > out[p]!) out[p] = strong;
    }
  }
  return new Mask(of, out);
}

interface StraightLine { readonly from: Spot; readonly to: Spot; /** Degrees clockwise from level, above -90 up to 90 for upright. */ readonly angle: number; readonly length: number }
/** Lines are looked for on a copy whose longer side is no more than this; a step of light weaker than LEAST of 255 is no edge. */
const SEEN = 512, LEAST = 6;
/** The edge of a pixel tells its own way only roughly, in steps where a slanting line is drawn without soft pixels: so it votes for all lines within so many degrees of it, and belongs to one that leans no more than LEANS away. */
const VOTES = 24, LEANS = 30;
/** A line is first read off within ROUGHLY pixels of where the votes lie, and then holds what lies within NEAR of it, also where the light changes the other way round, as along the squares of a floor; it may have gaps of so many pixels, or that share of the longer side. */
const ROUGHLY = 2.5, NEAR = 1.25, GAP = [3, 0.02] as const;
/** An edge has a point in nearly every row or column that it crosses, and so many times as many as lie on one side of it or the other, so many pixels off: in grain and leaves points lie everywhere, and some of them in a row by chance. */
const DENSE = 0.7, CLEARLY = 3, BESIDE = 4;
/** Two lines that lean alike within so many degrees and lie no farther apart than so many pixels are the two sides of one stroke: its middle is the line, when they are of one length within that share. */
const ONE_STROKE = [3, 3, 0.25] as const;
/** After so many places in a row where the votes promised a line and none was long enough, or so many lines, the search ends. */
const MISSES = 30, MOST_LINES = 200;
const RAD = Math.PI / 180;

/** The copy that lines are read from: each of its pixels is the mean light of a square of `by` pixels. */
function smallLights(of: Picture): { readonly light: Float32Array; readonly width: number; readonly height: number; readonly by: number } {
  const by = Math.max(1, Math.ceil(Math.max(of.width, of.height) / SEEN));
  if (by === 1) return { light: lightsOf(of), width: of.width, height: of.height, by };
  const { data } = of, width = Math.ceil(of.width / by), height = Math.ceil(of.height / by), light = new Float32Array(width * height), sums = new Float64Array(width);
  for (let y = 0, at = 0; y < of.height; y += 1) {
    for (let cell = 0, x = 0; cell < width; cell += 1) {
      let sum = 0;
      for (const end = Math.min(of.width, x + by); x < end; x += 1, at += 4) { const a = data[at + 3]!, one = 54 * data[at]! + 183 * data[at + 1]! + 19 * data[at + 2]!; sum += a === 255 ? one : (one * a - 65_280 * (255 - a)) / 255; }
      sums[cell]! += sum;
    }
    if ((y + 1) % by && y < of.height - 1) continue;
    const row = Math.floor(y / by), high = y + 1 - row * by;
    for (let cell = 0; cell < width; cell += 1) { light[row * width + cell] = sums[cell]! / 256 / (high * (Math.min(of.width, (cell + 1) * by) - cell * by)); sums[cell] = 0; }
  }
  return { light, width, height, by };
}

interface EdgePoints { readonly x: Float32Array; readonly y: Float32Array; /** Which way it gets lighter there, in degrees from 0 to 360. */ readonly turn: Float32Array; readonly many: number }
/** The middle of every edge, to a part of a pixel: where the step of light is stronger than on both sides of it. */
function edgePoints(light: Float32Array, width: number, height: number): EdgePoints {
  const strong = new Float32Array(width * height), across = new Float32Array(width * height), along = new Float32Array(width * height);
  for (let y = 0, p = 0; y < height; y += 1) {
    const up = Math.max(0, y - 1) * width, row = y * width, down = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x += 1, p += 1) {
      const l = x ? x - 1 : 0, r = x < width - 1 ? x + 1 : x;
      across[p] = light[up + r]! + 2 * light[row + r]! + light[down + r]! - light[up + l]! - 2 * light[row + l]! - light[down + l]!;
      along[p] = light[down + l]! + 2 * light[down + x]! + light[down + r]! - light[up + l]! - 2 * light[up + x]! - light[up + r]!;
      strong[p] = Math.sqrt(across[p]! * across[p]! + along[p]! * along[p]!) / 4;
    }
  }
  const xs: number[] = [], ys: number[] = [], turns: number[] = [];
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    const here = strong[p]!;
    if (here < LEAST) continue;
    const dx = Math.round(across[p]! / (here * 4)), dy = Math.round(along[p]! / (here * 4)), at = (u: number, v: number): number => (u < 0 || v < 0 || u >= width || v >= height ? 0 : strong[v * width + u]!), before = at(x - dx, y - dy), after = at(x + dx, y + dy);
    if (here < before || here <= after) continue;
    const bend = before - 2 * here + after, off = bend ? Math.max(-0.5, Math.min(0.5, (before - after) / (2 * bend))) : 0, turn = Math.atan2(along[p]!, across[p]!) / RAD;
    xs.push(x + 0.5 + off * dx); ys.push(y + 0.5 + off * dy); turns.push(turn < 0 ? turn + 360 : turn);
  }
  return { x: Float32Array.from(xs), y: Float32Array.from(ys), turn: Float32Array.from(turns), many: xs.length };
}

interface Run { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly long: number; readonly points: readonly number[] }
/** The straight line nearest to some points, as its middle and its direction. */
function lineThrough(points: readonly number[], x: Float32Array, y: Float32Array): { readonly mx: number; readonly my: number; readonly dx: number; readonly dy: number } {
  let mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
  for (const n of points) { mx += x[n]!; my += y[n]!; }
  mx /= points.length; my /= points.length;
  for (const n of points) { const u = x[n]! - mx, v = y[n]! - my; xx += u * u; yy += v * v; xy += u * v; }
  const turn = Math.atan2(2 * xy, xx - yy) / 2;
  return { mx, my, dx: Math.cos(turn), dy: Math.sin(turn) };
}

/** The middle between the two sides of one stroke; the longer one alone where they differ much in length; null when they are no such pair. */
function oneStroke(one: Run, other: Run): Run | null {
  const lean = Math.abs(Math.atan2(one.y2 - one.y1, one.x2 - one.x1) - Math.atan2(other.y2 - other.y1, other.x2 - other.x1)) / RAD % 180, dx = (other.x2 - other.x1) / other.long, dy = (other.y2 - other.y1) / other.long;
  if (Math.min(lean, 180 - lean) > ONE_STROKE[0]) return null;
  const apart = Math.abs(((one.x1 + one.x2) / 2 - other.x1) * dy - ((one.y1 + one.y2) / 2 - other.y1) * dx), t1 = (one.x1 - other.x1) * dx + (one.y1 - other.y1) * dy, t2 = (one.x2 - other.x1) * dx + (one.y2 - other.y1) * dy;
  if (apart > ONE_STROKE[1] || Math.min(Math.max(t1, t2), other.long) - Math.max(Math.min(t1, t2), 0) <= Math.min(one.long, other.long) / 2) return null;
  if (Math.abs(one.long - other.long) > ONE_STROKE[2] * Math.max(one.long, other.long)) return one.long > other.long ? one : other;
  const [ax, ay, bx, by] = t1 <= t2 ? [one.x1, one.y1, one.x2, one.y2] : [one.x2, one.y2, one.x1, one.y1], x1 = (ax + other.x1) / 2, y1 = (ay + other.y1) / 2, x2 = (bx + other.x2) / 2, y2 = (by + other.y2) / 2;
  return { x1, y1, x2, y2, long: Math.hypot(x2 - x1, y2 - y1), points: [] };
}

/** The long straight lines of a picture, the longest first, each as {from, to, angle, length}: from its left end to its right one in pixels, with its angle in degrees clockwise from level (90 is upright); `least` (0.2) is the shortest that counts, as a share of the longer side. */
function lines(picture: Picture, how?: { readonly least?: number }): StraightLine[] {
  const call = 'lines(picture, {least})', of = pictureIn(picture, call), { least = 0.2 } = optionsIn(how, ['least'], call) as { least?: number };
  inRange(least, 0.02, 1, `${call}: least`, 'It is the shortest line that counts, as a share of the longer side of the picture.');
  const { by, height, light, width } = smallLights(of), { many, turn, x, y } = edgePoints(light, width, height), shortest = least * Math.max(of.width, of.height) / by, gap = Math.max(GAP[0], GAP[1] * Math.max(width, height));
  const reach = Math.ceil(Math.hypot(width, height) / 2) + 2, across = reach * 2 + 1, votes = new Uint16Array(360 * across), cos = Float64Array.from({ length: 360 }, (_, n) => Math.cos(n * RAD)), sin = Float64Array.from({ length: 360 }, (_, n) => Math.sin(n * RAD));
  const offOf = (n: number, at: number): number => (x[n]! - width / 2) * cos[at]! + (y[n]! - height / 2) * sin[at]!, awayOf = (n: number, at: number): number => { const leans = Math.abs(turn[n]! - at); return Math.min(leans, 360 - leans); };
  const vote = (n: number, much: number): void => { for (let d = -VOTES; d <= VOTES; d += 1) { const at = (Math.round(turn[n]!) + d + 360) % 360; votes[at * across + Math.round(offOf(n, at)) + reach]! += much; } };
  for (let n = 0; n < many; n += 1) vote(n, 1);
  const isTaken = new Uint8Array(many), isTried = new Uint8Array(votes.length), found: Run[] = [];
  for (let misses = 0; misses < MISSES && found.length < MOST_LINES;) {
    let top = -1, most = Math.max(4, shortest / 4) - 1;
    for (let cell = 0; cell < votes.length; cell += 1) if (votes[cell]! > most && !isTried[cell]) { top = cell; most = votes[cell]!; }
    if (top < 0) break;
    const at = Math.floor(top / across), off = top % across - reach, rough: number[] = [], runs: Run[] = [];
    for (let n = 0; n < many; n += 1) if (!isTaken[n] && awayOf(n, at) <= LEANS && Math.abs(offOf(n, at) - off) <= ROUGHLY) rough.push(n);
    if (rough.length > 1) {
      const first = lineThrough(rough, x, y), near: number[] = [];
      for (let n = 0; n < many; n += 1) if (!isTaken[n] && Math.min(awayOf(n, at), 180 - awayOf(n, at)) <= LEANS && Math.abs((x[n]! - first.mx) * first.dy - (y[n]! - first.my) * first.dx) <= NEAR) near.push(n);
      const { dx, dy, mx, my } = near.length > 1 ? lineThrough(near, x, y) : first, placed = near.map((n) => ({ n, t: (x[n]! - mx) * dx + (y[n]! - my) * dy })).sort((one, other) => one.t - other.t), half = 0.5 / Math.max(Math.abs(dx), Math.abs(dy));
      for (let from = 0, to = 0; from < placed.length; from = to + 1) {
        for (to = from; to + 1 < placed.length && placed[to + 1]!.t - placed[to]!.t <= gap; to += 1);
        const t1 = placed[from]!.t - half, t2 = placed[to]!.t + half;
        if (t2 - t1 < shortest || to - from + 1 < DENSE * (t2 - t1) * Math.max(Math.abs(dx), Math.abs(dy))) continue;
        let one = 0, other = 0;
        for (let n = 0; n < many; n += 1) { const t = (x[n]! - mx) * dx + (y[n]! - my) * dy, aside = (x[n]! - mx) * dy - (y[n]! - my) * dx; if (t < t1 || t > t2 || Math.min(awayOf(n, at), 180 - awayOf(n, at)) > LEANS) continue; if (Math.abs(aside - BESIDE) <= NEAR) one += 1; else if (Math.abs(aside + BESIDE) <= NEAR) other += 1; }
        if (to - from + 1 >= CLEARLY * Math.min(one, other)) runs.push({ x1: mx + dx * t1, y1: my + dy * t1, x2: mx + dx * t2, y2: my + dy * t2, long: t2 - t1, points: placed.slice(from, to + 1).map(({ n }) => n) });
      }
    }
    if (!runs.length) { misses += 1; for (let d = -2; d <= 2; d += 1) for (let o = -2; o <= 2; o += 1) isTried[((at + d + 360) % 360) * across + Math.min(across - 1, Math.max(0, off + o + reach))] = 1; continue; }
    misses = 0;
    for (const run of runs) {
      for (const n of run.points) { isTaken[n] = 1; vote(n, -1); }
      const pair = found.findIndex((other) => oneStroke(run, other));
      if (pair < 0) found.push(run); else found[pair] = oneStroke(run, found[pair]!)!;
    }
  }
  return found.map(({ long, x1, x2, y1, y2 }): StraightLine => {
    const isForward = x2 > x1 + 1e-6 || (Math.abs(x2 - x1) <= 1e-6 && y2 > y1), [fx, fy, tx, ty] = isForward ? [x1, y1, x2, y2] : [x2, y2, x1, y1], angle = Math.atan2(ty - fy, tx - fx) / RAD, place = (value: number, most: number): number => rounded(Math.min(most, Math.max(0, value * by)), 1);
    return { from: [place(fx, of.width), place(fy, of.height)], to: [place(tx, of.width), place(ty, of.height)], angle: rounded(angle <= -90 ? angle + 180 : angle, 2), length: rounded(long * by, 1) };
  }).sort((one, other) => other.length - one.length);
}

const COUNTED = ['light', 'red', 'green', 'blue', 'hue'] as const;
interface HistogramHow { readonly mask?: unknown; readonly bins?: number; readonly of?: (typeof COUNTED)[number] }

/** How the picture, or what a `mask` covers of it, is spread over `bins` (32) steps, as that many shares that add up to 1: of its light from dark to light, of 'red', 'green' or 'blue' from none to full, or of its 'hue' round the color wheel from red, each pixel counted by how strong its color is. */
function histogram(picture: Picture, how?: HistogramHow): number[] {
  const call = 'histogram(picture, {mask, bins, of})', of = pictureIn(picture, call), { bins = 32, mask, of: what = 'light' } = optionsIn(how, ['mask', 'bins', 'of'], call) as HistogramHow;
  if (!COUNTED.includes(what)) throw new Error(`${call}: of is 'light', 'red', 'green', 'blue' or 'hue', not ${said(what)}.`);
  if (!Number.isInteger(bins)) throw new Error(`${call}: bins is a whole number from 1 to 256, not ${said(bins)}.`);
  inRange(bins, 1, 256, `${call}: bins`, 'It is how many shares come back.');
  const cover = coverOn(of, mask, call), { data } = of, sums = new Float64Array(bins), kind = COUNTED.indexOf(what);
  for (let p = 0, at = 0; at < data.length; p += 1, at += 4) {
    const weight = data[at + 3]! * (cover ? cover[p]! : 255);
    if (!weight) continue;
    const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
    if (kind < 4) { sums[((kind ? data[at + kind - 1]! : (54 * r + 183 * g + 19 * b + 128) >> 8) * bins) >> 8]! += weight; continue; }
    const most = Math.max(r, g, b), strong = most - Math.min(r, g, b);
    if (strong) sums[Math.min(bins - 1, Math.floor((most === r ? ((g - b) / strong + 6) % 6 : most === g ? (b - r) / strong + 2 : (r - g) / strong + 4) * bins / 6))]! += weight * strong;
  }
  const all = sums.reduce((sum, one) => sum + one, 0);
  if (!all) throw kind < 4 ? nothingThere(call) : new Error(`${call}: nothing there has a color, it is all gray, so its hues cannot be counted. Ask for of: 'light'.`);
  return Array.from(sums, (one) => one / all);
}

/** The shares of a picture, or of what a mask covers of it, that are burnt out: `dark` sunk in black and `bright` burnt out to white, each from 0 to 1. */
function clipped(picture: Picture, mask?: unknown, how?: undefined): { dark: number; bright: number } {
  readHow(how, [], 'clipped(picture, mask)');
  const call = 'clipped(picture, mask)', of = pictureIn(picture, call), cover = coverOn(of, mask, call), { data } = of;
  let all = 0, dark = 0, bright = 0;
  for (let p = 0, at = 0; at < data.length; p += 1, at += 4) {
    const weight = data[at + 3]! * (cover ? cover[p]! : 255), r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
    all += weight;
    if (r >= BURNT && g >= BURNT && b >= BURNT) bright += weight; else if (r <= SUNK && g <= SUNK && b <= SUNK) dark += weight;
  }
  if (!all) throw nothingThere(call);
  return { dark: rounded(dark / all, 4), bright: rounded(bright / all, 4) };
}

/** What counts as gray or white: no darker than DIM of 255, red, green and blue no farther apart than GRAYISH, and not burnt out, which has no tint left. The same grays tell the cast of a photo in the library (library/photoMeasurements.ts). */
const DIM = 0.15 * 255, GRAYISH = 0.16 * 255;

/** The tint that lies over the grays and whites of a picture, or of what a mask covers of it: `color` is what a white thing looks like in it ('#ffffff' for none), `strength` how far that is from white, 0 to 1 (below 0.03 nobody sees it, above 0.17 the thing itself may be of that color), and `grays` the share of it that is gray or white and tells it: below a half they may be a cream or bluish thing by itself, and where all the rest is tinted the other way none is told. */
function colorCast(picture: Picture, mask?: unknown, how?: undefined): { color: string; strength: number; grays: number } {
  readHow(how, [], 'colorCast(picture, mask)');
  const call = 'colorCast(picture, mask)', of = pictureIn(picture, call), cover = coverOn(of, mask, call), { data } = of;
  let all = 0, gray = 0, red = 0, green = 0, blue = 0;
  const rest = [0, 0, 0] as [number, number, number];
  for (let p = 0, at = 0; at < data.length; p += 1, at += 4) {
    const weight = data[at + 3]! * (cover ? cover[p]! : 255), r = data[at]!, g = data[at + 1]!, b = data[at + 2]!, most = r > g ? (r > b ? r : b) : g > b ? g : b, least = r < g ? (r < b ? r : b) : g < b ? g : b;
    all += weight;
    if (!weight || least >= BURNT || lightOf(r, g, b) <= DIM) continue;
    if (most - least >= GRAYISH) { rest[0] += weight * r; rest[1] += weight * g; rest[2] += weight * b; continue; }
    gray += weight; red += weight * r; green += weight * g; blue += weight * b;
  }
  if (!all) throw nothingThere(call);
  if (!gray) return { color: '#ffffff', strength: 0, grays: 0 };
  const mean = [red / gray, green / gray, blue / gray] as const, most = Math.max(...mean), tint = tintOf(mean), other = tintOf(rest.map((one) => one / all) as [number, number, number]);
  // A tint of the light lies over everything. Where most of the picture leans the other way, these few grays are no witnesses: a cream mug on blue paper is cream.
  if (gray < all / 2 && tint.warm * other.warm + tint.green * other.green * 4 < 0) return { color: '#ffffff', strength: 0, grays: rounded(gray / all, 4) };
  return { color: colorText(mean.map((one) => one * 255 / most)), strength: rounded(Math.min(1, Math.hypot(tint.warm, tint.green * 2)), 3), grays: rounded(gray / all, 4) };
}

/** Grain of this many steps of 255 or more is as grainy as it gets; and a number so large that the kit's measure, which holds what a camera makes below a step and a half, never comes to that. */
const GRAINY = 0.05 * 255, UNHELD = 1000;

/** Of the grain of a film, which holds together over a pixel or two, a step from pixel to pixel has this much; of a weave, a brush stroke or a crease it has far less. As the kit does, the most even tenth of all places tells it. */
const FROM_NEAR = 0.75, MOST_EVEN = 0.1, PLACE = 8, PLACES = 6000;
/** How far each pixel lies off its neighbors, all slopes and lines taken out, in the most even places that are whole. */
function grainFromNear({ data, height, width }: { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number }): number {
  const every = Math.max(PLACE, Math.floor(Math.sqrt(width * height / PLACES))), found: number[] = [], light = new Float32Array(PLACE * PLACE);
  for (let top = 0; top + PLACE <= height; top += every) for (let left = 0; left + PLACE <= width; left += every) {
    let isWhole = true, sum = 0;
    for (let y = 0, n = 0; y < PLACE && isWhole; y += 1) for (let x = 0, at = ((top + y) * width + left) * 4; x < PLACE; x += 1, n += 1, at += 4) {
      const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
      if (data[at + 3]! < 250 || Math.min(r, g, b) >= BURNT || Math.max(r, g, b) <= SUNK) { isWhole = false; break; }
      light[n] = lightOf(r, g, b);
    }
    if (!isWhole) continue;
    for (let y = 1; y < PLACE - 1; y += 1) for (let x = 1, n = y * PLACE + 1; x < PLACE - 1; x += 1, n += 1) {
      const off = light[n - PLACE - 1]! + light[n - PLACE + 1]! + light[n + PLACE - 1]! + light[n + PLACE + 1]! - 2 * (light[n - 1]! + light[n + 1]! + light[n - PLACE]! + light[n + PLACE]!) + 4 * light[n]!;
      sum += off * off;
    }
    found.push(Math.sqrt(sum) / (PLACE - 2) / 6);
  }
  return found.sort((one, other) => one - other)[Math.floor(found.length * MOST_EVEN)] ?? 0;
}

/** How grainy a picture is, or what a mask covers of it, from 0 for a clean one to 1: read in its most even places of 8 by 8 pixels from one pixel to the next, so that the weave of a cloth is not taken for grain; a photo in good light is near 0.1, one from a dim room near 0.5. */
function noiseLevel(picture: Picture, mask?: unknown, how?: undefined): number {
  readHow(how, [], 'noiseLevel(picture, mask)');
  const call = 'noiseLevel(picture, mask)', of = pictureIn(picture, call), cover = coverOn(of, mask, call);
  let view: { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number } = of, places = 0;
  if (cover) { const data = of.data.slice(); for (let p = 0; p < cover.length; p += 1) data[p * 4 + 3] = Math.min(data[p * 4 + 3]!, cover[p]!); view = { ...of, data }; }
  const { noise } = noiseOf(view, (r, g, b, into, at) => { into[at] = lightOf(r, g, b); into[at + 1] = Math.min(r, g, b) >= BURNT || Math.max(r, g, b) <= SUNK ? 0 : 1; }, () => { places += 1; return UNHELD; });
  if (!places) throw new Error(`${call}: no place of 8 by 8 pixels is whole there, painted and neither burnt out nor sunk in black, so its grain cannot be read. Give a larger part of the picture.`);
  return rounded(Math.min(1, Math.min(noise * UNHELD, grainFromNear(view) / FROM_NEAR) / GRAINY), 3);
}

/** The light is read in cells on a copy whose longer side is so long, and told for so many parts a side. */
const CELLS = 48, PARTS = 8, DARKEST = 0.003;
/**
 * The ground of a picture is what most of it has wherever its light changes slowly, as the kit reads the light on a face (kit/flat.ts): from a cell
 * of each of these shares of all lights on, a cell belongs to it when its light, as a logarithm, lies so near to the light laid through the others
 * and its tint so near, more loosely at first; the largest such ground counts, and a table under a wall is none of the wall.
 */
const STARTS = [0.12, 0.3, 0.5, 0.7, 0.88], SAME_GROUND = 0.07, SAME_TINT = 0.05, TURNS = 7, LEAST_GROUND = 0.04;
interface Ground { readonly log: (u: number, v: number, c: number) => number; /** How far each cell is of it, 0 for none. */ readonly parts: Float32Array; readonly share: number }
function groundIn(cells: Cells, shares: Float32Array): Ground {
  const { h, logs, w } = cells, there = [...shares.keys()].filter((p) => shares[p]! > 0), byLight = [...there].sort((one, other) => lightIn(logs, one) - lightIn(logs, other)), off = [0, 0, 0];
  let best: Ground = { log: fieldThrough(cells, shares, 1, 1).log, parts: shares, share: 0 };
  for (const start of STARTS) {
    const seed = byLight[Math.floor(byLight.length * start)]!, parts = new Float32Array(shares.length);
    let log: Ground['log'] | null = null, share = 0;
    for (let turn = 0; turn < TURNS; turn += 1) {
      const loose = Math.max(1, 5 - turn);
      let many = 0;
      for (const p of there) {
        for (let c = 0; c < 3; c += 1) off[c] = logs[p * 3 + c]! - (log ? log((p % w + 0.5) / w, (Math.floor(p / w) + 0.5) / h, c) : logs[seed * 3 + c]!);
        const light = lightIn(off, 0) / (SAME_GROUND * loose), tint = Math.hypot(off[0]! - off[1]!, off[2]! - off[1]!) / (SAME_TINT * Math.min(2.5, loose));
        parts[p] = Math.abs(light) < 1 && tint < 1 ? shares[p]! * (1 - light * light) * (1 - tint * tint) : 0;
        if (parts[p]) many += 1;
      }
      if (many < there.length * LEAST_GROUND) break;
      share = many / there.length; log = fieldThrough(cells, parts, turn < 2 ? 1 : 2, turn < 2 ? 1 : 2).log;
    }
    if (log && share > best.share + 0.02) best = { log, parts, share };
  }
  return best;
}

/** How even the light is across a picture, or across what a mask covers of it: `even` is the light in its darkest part as a share of that in its lightest, 1 for the same light everywhere and 0.5 where one part gets half the light, read from the light that changes slowly over its ground and not from the things on it; `darkest` and `lightest` are those parts as boxes {left, top, right, bottom}; `ground` is the share of it that is this one ground, and below a half, as on a beach, there is none to speak of and `even` says little. */
function evenness(picture: Picture, mask?: unknown, how?: undefined): { even: number; darkest: Box; lightest: Box; ground: number } {
  readHow(how, [], 'evenness(picture, mask)');
  const call = 'evenness(picture, mask)', of = pictureIn(picture, call), cover = coverOn(of, mask, call), { data, height, width } = of;
  const by = Math.min(1, CELLS / Math.max(width, height)), w = Math.max(1, Math.round(width * by)), h = Math.max(1, Math.round(height * by)), logs = new Float32Array(w * h * 3), shares = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const l = Math.floor(x * width / w), r = Math.max(l + 1, Math.floor((x + 1) * width / w)), t = Math.floor(y * height / h), b = Math.max(t + 1, Math.floor((y + 1) * height / h)), hop = Math.max(1, Math.floor((r - l) / 8)), sum = [0, 0, 0];
    let weight = 0, seen = 0;
    for (let v = t; v < b; v += hop) for (let u = l; u < r; u += hop) { const p = v * width + u, one = data[p * 4 + 3]! * (cover ? cover[p]! : 255); seen += 1; weight += one; for (let c = 0; c < 3; c += 1) sum[c]! += LINEAR[data[p * 4 + c]!]! * one; }
    if (!weight) continue;
    shares[y * w + x] = weight / seen / 65_025;
    for (let c = 0; c < 3; c += 1) logs[(y * w + x) * 3 + c] = Math.log(sum[c]! / weight + DARKEST);
  }
  if (!shares.some(Boolean)) throw nothingThere(call);
  const { log, parts, share } = groundIn({ w, h, logs }, shares), wide = Math.min(PARTS, w), high = Math.min(PARTS, h);
  const boxOf = (n: number): Box => ({ left: Math.round(n % wide * width / wide), top: Math.round(Math.floor(n / wide) * height / high), right: Math.round((n % wide + 1) * width / wide), bottom: Math.round((Math.floor(n / wide) + 1) * height / high) });
  let dark = -1, bright = -1, low = Infinity, top = -Infinity;
  for (let n = 0; n < wide * high; n += 1) {
    const i = n % wide, j = Math.floor(n / wide);
    let isThere = false;
    for (let y = Math.floor(j * h / high); y < Math.ceil((j + 1) * h / high) && !isThere; y += 1) for (let x = Math.floor(i * w / wide); x < Math.ceil((i + 1) * w / wide); x += 1) if (parts[y * w + x]) { isThere = true; break; }
    if (!isThere) continue;
    const u = (i + 0.5) / wide, v = (j + 0.5) / high, light = lightIn([log(u, v, 0), log(u, v, 1), log(u, v, 2)], 0);
    if (light < low - TIE) { low = light; dark = n; }
    if (light > top + TIE) { top = light; bright = n; }
  }
  return { even: rounded(Math.min(1, Math.exp(low - top)), 3), darkest: boxOf(dark), lightest: boxOf(bright), ground: rounded(share, 3) };
}

/** A part that is as light as the other in both pictures, and one that varies as the other, is alike although its numbers differ a little: so much, of 255 squared. */
const SAME_LIGHT = (0.01 * 255) ** 2, SAME_SPREAD = (0.03 * 255) ** 2, WINDOW = 8, STEP = 4;

/** How alike two pictures look, from 0 to 1: 1 for the same picture, over 0.97 for the same photo in another size or saved again, about a half for two things on the same ground, 0.1 to 0.25 for two that share nothing, and a mirrored, turned or closely cropped copy is another picture to it; both are laid on white, brought to one small size and held against each other part by part, in light and in color. */
function alike(one: Picture, other: Picture, how?: undefined): number {
  readHow(how, [], 'alike(one, other)');
  const call = 'alike(one, other)', a = smallCopyOf('', pictureIn(one, call)).data, b = smallCopyOf('', pictureIn(other, call)).data, side = Math.round(Math.sqrt(a.length / 4)), count = WINDOW * WINDOW;
  let sum = 0, many = 0;
  for (let c = 0; c < 3; c += 1) for (let top = 0; top + WINDOW <= side; top += STEP) for (let left = 0; left + WINDOW <= side; left += STEP) {
    let x = 0, y = 0, xx = 0, yy = 0, xy = 0;
    for (let v = 0; v < WINDOW; v += 1) for (let u = 0, p = ((top + v) * side + left) * 4 + c; u < WINDOW; u += 1, p += 4) { const m = a[p]!, n = b[p]!; x += m; y += n; xx += m * m; yy += n * n; xy += m * n; }
    const mx = x / count, my = y / count, both = xy / count - mx * my;
    sum += (2 * mx * my + SAME_LIGHT) * (2 * both + SAME_SPREAD) / ((mx * mx + my * my + SAME_LIGHT) * (xx / count - mx * mx + yy / count - my * my + SAME_SPREAD)); many += 1;
  }
  return rounded(Math.min(1, Math.max(0, sum / many)), 4);
}

/** The weight of a mask and where its middle lies. */
function weightOf({ data, height, width }: Cover, call: string): { readonly sum: number; readonly x: number; readonly y: number } {
  let sum = 0, sx = 0, sy = 0;
  for (let y = 0, p = 0; y < height; y += 1) { let row = 0, rx = 0; for (let x = 0; x < width; x += 1, p += 1) { const one = data[p]!; if (one) { row += one; rx += one * x; } } sum += row; sx += rx; sy += row * y; }
  if (!sum) throw new Error(`${call}: this mask is empty, so it has no middle and no shape. Ask how much it covers first, and go on only when that is more than nothing.`);
  return { sum, x: sx / sum + 0.5, y: sy / sum + 0.5 };
}

/** Where the weight of a mask lies, as [x, y] in pixels: the middle of all it covers, a half-covered pixel counting as half. */
function centroid(mask: unknown): Spot {
  const { x, y } = weightOf(coverAlone(mask, 'centroid(mask)'), 'centroid(mask)');
  return [rounded(x, 2), rounded(y, 2)];
}

/** How well a mask matches itself mirrored at its own middle, each from 0 to 1: `across` with left and right changed, `down` with top and bottom changed; 1 is the same shape on both sides. */
function symmetry(mask: unknown): { across: number; down: number } {
  const call = 'symmetry(mask)', cover = coverAlone(mask, call), { data, height, width } = cover, { sum, x, y } = weightOf(cover, call), left = Math.round(2 * x) - 1, top = Math.round(2 * y) - 1;
  let across = 0, down = 0;
  for (let v = 0, p = 0; v < height; v += 1) for (let u = 0; u < width; u += 1, p += 1) {
    const one = data[p]!;
    if (!one) continue;
    const i = left - u, j = top - v;
    if (i >= 0 && i < width) across += Math.min(one, data[v * width + i]!);
    if (j >= 0 && j < height) down += Math.min(one, data[j * width + u]!);
  }
  return { across: rounded(across / (2 * sum - across), 3), down: rounded(down / (2 * sum - down), 3) };
}

/** A shape whose weight lies less than this share farther along one way than across it has no long way: then its outline tells how it leans, if it is a rectangle, as the kit reads a card; that is read on a copy no longer than OUTLINE. */
const NO_LEAN = 0.05, OUTLINE = 512;

/** How a mask leans and how large it is that way: `angle` in degrees clockwise from level (above -90, up to 90 for upright) of the way its weight is spread longest, or of its long side where it is as wide as long, 0 for a round one; `length` along that and `width` across it, in pixels. */
function longAxis(mask: unknown): { angle: number; length: number; width: number } {
  const call = 'longAxis(mask)', cover = coverAlone(mask, call), { data, height, width } = cover, { sum, x: cx, y: cy } = weightOf(cover, call);
  let xx = 0, yy = 0, xy = 0, least = 1;
  for (let p = 0; p < data.length; p += 1) if (data[p]! >= HALF) { least = HALF; break; }
  const corners: Spot[] = [];
  for (let y = 0, p = 0; y < height; y += 1) {
    let first = -1, last = -1;
    for (let x = 0; x < width; x += 1, p += 1) { const one = data[p]!; if (!one) continue; const u = x + 0.5 - cx, v = y + 0.5 - cy; xx += one * u * u; yy += one * v * v; xy += one * u * v; if (one >= least) { if (first < 0) first = x; last = x; } }
    if (first >= 0) corners.push([first, y], [last + 1, y], [first, y + 1], [last + 1, y + 1]);
  }
  xx = xx / sum + 1 / 12; yy = yy / sum + 1 / 12; xy /= sum;
  const reachAt = (turn: number): readonly [number, number] => { const dx = Math.cos(turn), dy = Math.sin(turn); let low = Infinity, high = -Infinity, near = Infinity, far = -Infinity; for (const [x, y] of corners) { const along = x * dx + y * dy, aside = y * dx - x * dy; low = Math.min(low, along); high = Math.max(high, along); near = Math.min(near, aside); far = Math.max(far, aside); } return [high - low, far - near]; };
  let turn = Math.atan2(2 * xy, xx - yy) / 2;
  if (Math.hypot(xx - yy, 2 * xy) < NO_LEAN * (xx + yy)) {
    const by = Math.max(1, Math.ceil(Math.max(width, height) / OUTLINE)), w = Math.ceil(width / by), h = Math.ceil(height / by), solid = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (data[Math.min(height - 1, y * by + (by >> 1)) * width + Math.min(width - 1, x * by + (by >> 1))]! >= least) solid[(y * w + x) * 4 + 3] = 255;
    turn = -(outlineAngle({ data: solid, width: w, height: h }) ?? 0) * RAD;
    turn -= Math.round(turn / (Math.PI / 2) - TIE) * (Math.PI / 2);
    const [long, wide] = reachAt(turn);
    if (wide > long + TIE) turn += Math.PI / 2;
  }
  const [long, wide] = reachAt(turn), angle = turn / RAD;
  return { angle: rounded(angle <= -90 ? angle + 180 : angle > 90 ? angle - 180 : angle, 2), length: rounded(long, 2), width: rounded(wide, 2) };
}

export const SEEING = { colorAt, detail, calmest, edges, lines, histogram, clipped, colorCast, noiseLevel, evenness, alike, centroid, symmetry, longAxis } as const;
export const SEEING_ALSO = {
  sample: 'colorAt', pick: 'colorAt', getPixel: 'colorAt', busyness: 'detail', complexity: 'detail', edgeDensity: 'detail', quietest: 'calmest', freeSpace: 'calmest', emptyArea: 'calmest',
  edgeMap: 'edges', sobel: 'edges', findEdges: 'edges', straightLines: 'lines', houghLines: 'lines', blownOut: 'clipped', clipping: 'clipped', tintOf: 'colorCast', whiteBalanceOf: 'colorCast',
  lightEvenness: 'evenness', similarity: 'alike', perceptualHash: 'alike', ssim: 'alike', centerOf: 'centroid', centerOfMass: 'centroid', orientation: 'longAxis', principalAxis: 'longAxis', minAreaRect: 'longAxis',
} as const satisfies Readonly<Record<string, keyof typeof SEEING>>;
