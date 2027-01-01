/**
 * What changed in a photo beside what a program made of the wish: measured, for nothing, on the things that were cut out of it. A measure cannot
 * read a wish, which comes in any language: whoever looks is asked whether it belongs to it, and only what no wish wants is a fault by itself.
 */
import { boxOf as solidBox, cut, scaled } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import type { ProgramBoxLaid } from '@/lib/automation/programBox/programBox';
import { asSeen } from '@/lib/pixelOps/asSeen';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { dimensionText } from '@/lib/shell/copyFormat';

import type { Thing } from './contract';
import type { Memory } from './passes';

export interface Unasked { readonly why: string; /** Where in the finished picture, when it is one place. */ readonly box: Box | null; /** Wrong whatever they asked. All else is a question for whoever looks. */ readonly isFault?: true }
export interface FoundThing { readonly words: string; readonly thing: Thing }

/** A wish that says one of these gets another size, place or frame because it asks for it. */
const NAMES_A_PLACE = /\d{3}|\b(?:siz\w+|large\w*|big\w*|small\w*|tall\w*|wid(?:e|er|th)|high\w*|height|fill\w*|full|fram(?:e|ing)|crop\w*|trim\w*|cent(?:er|re)\w*|middle|left|right|top|bottom|upper|lower|corner|edge|mov(?:e|es|ing)|clos(?:e|er|eup)|zoom\w*|nearer|square|round|circle|upright|portrait|landscape|vertical|horizontal|banner|cover|story|stories|post|reel|instagram|facebook|pinterest|etsy|amazon|ebay|shopify|listing|catalog\w*|shop|print\w*|poster|flyer|card|icon|thumb\w*|format|ratio|straight\w*|level|crooked|turn\w*|rotat\w*|flip\w*|mirror\w*|tilt\w*|angle|front|together|next to|beside|side by side|collage|set|row|grid|arrang\w*|transparent|cut ?-?out|sticker|look|style|like (?:the|this|in))\b/iu;
export const namesAPlace = (wish: string): boolean => NAMES_A_PLACE.test(wish.replace(/#[\da-f]{6}\b/giu, ''));

/** Of the longer side: a thing that is so much larger or smaller, or lies so far off, one sees. The shape of the picture may be off by this. */
const SIZE = 0.06, PLACE = 0.03, SHAPE = 0.02;
/** One picture is the other in small when its sides fit so well and its light and dark lie so much alike. */
const FITS = 0.02, ALIKE = 0.7, COPY = 16;
/** So much of its fine texture must be left, against its coarse one FAR pixels apart: a new color changes both alike, only a blur takes the fine one alone. Steps under NOISE, of 255, are the grain and the JPEG of a photo. */
const TEXTURE = 0.7, FAR = 6, NOISE = 4, /** A thing with finer steps than this, on the average, has a texture. */ FINE = 1;
/** A place in one piece that took on another color: of 255 in a cell, that many cells along the longer side, and so many of them. */
const COLOR = 20, CELLS = 64, LEAST = 4;
/** Light that a thing throws on what lies around it goes with its color: so far, of the longer side. */
const AROUND = 0.06;

/** “the woven basket with its two handles; not …” → “The woven basket” */
export function nameOf(words: string): string {
  const short = words.split(/[,;:(]|\s(?:with|without|and|including|that|which|not)\s/iu, 1)[0]!.trim();
  return short.length < 3 || short.length > 48 ? 'The thing' : `${short.charAt(0).toUpperCase()}${short.slice(1)}`;
}

const lightOf = (data: Uint8ClampedArray, at: number): number => data[at]! * 0.3 + data[at + 1]! * 0.59 + data[at + 2]! * 0.11;
/** Whether light and dark lie alike in both, where the first is not clear. */
function isAlike(thing: Pixels, there: Pixels): boolean {
  const one = scaled(thing, COPY), other = scaled(there, COPY), a: number[] = [], b: number[] = [];
  if (one.width !== other.width || one.height !== other.height) return false;
  for (let at = 0; at < one.data.length; at += 4) if (one.data[at + 3]! > 200) { a.push(lightOf(one.data, at)); b.push(lightOf(other.data, at)); }
  const mean = (all: readonly number[]): number => all.reduce((sum, value) => sum + value, 0) / Math.max(1, all.length), ma = mean(a), mb = mean(b);
  let ab = 0, aa = 0, bb = 0;
  for (const [n, value] of a.entries()) { ab += (value - ma) * (b[n]! - mb); aa += (value - ma) ** 2; bb += (b[n]! - mb) ** 2; }
  // An even thing has nothing to compare: its shape alone tells.
  return a.length > 8 && (aa / a.length < 9 || ab >= ALIKE * Math.sqrt(aa * bb));
}

/** Where a thing lies now, by the places at which something was laid. */
function placeNow({ box, pixels }: Thing, now: Pixels, laid: readonly Box[]): { readonly was: Box; readonly is: Box } | null {
  const alpha = Uint8Array.from({ length: pixels.width * pixels.height }, (_, p) => pixels.data[p * 4 + 3]!), ink = solidBox(alpha, pixels.width, 1);
  const own = [box, ...(ink ? [{ left: box.left + ink.left, top: box.top + ink.top, right: box.left + ink.right, bottom: box.top + ink.bottom }] : [])];
  for (const is of laid) for (const was of own) {
    const x = (is.right - is.left) / (was.right - was.left), y = (is.bottom - is.top) / (was.bottom - was.top);
    if (Math.abs(x / y - 1) > FITS + 1 / Math.min(is.right - is.left, is.bottom - is.top)) continue;
    if (isAlike(cut(pixels, { left: was.left - box.left, top: was.top - box.top, right: was.right - box.left, bottom: was.bottom - box.top }), cut(now, is))) return { was, is };
  }
  return null;
}

/** How fine the inside of a thing is: the steps from pixel to pixel, and those as a share of the steps farther apart. */
function textureOf({ data, width }: Pixels, { box, pixels }: Thing): { readonly fine: number; readonly share: number } {
  let fine = 0, coarse = 0, count = 0;
  for (let y = FAR; y < pixels.height - FAR; y += 1) for (let x = FAR; x < pixels.width - FAR; x += 1) {
    const p = y * pixels.width + x;
    if ([p, p - FAR, p + FAR, p - FAR * pixels.width, p + FAR * pixels.width].some((one) => pixels.data[one * 4 + 3]! < 255)) continue;
    const at = ((y + box.top) * width + x + box.left) * 4, here = 4 * lightOf(data, at), step = (by: number): number => Math.max(0, Math.abs(here - lightOf(data, at - by * 4) - lightOf(data, at + by * 4) - lightOf(data, at - by * width * 4) - lightOf(data, at + by * width * 4)) - NOISE);
    fine += step(1); coarse += step(FAR); count += 1;
  }
  return { fine: fine / Math.max(1, count), share: fine / Math.max(1, coarse) };
}

/** The largest place away from the things that has another color now. Only where a thing got one: a new ground is another matter. */
function colorElsewhere(was: Pixels, now: Pixels, things: readonly FoundThing[]): Box | null {
  const { height, width } = was, long = Math.max(width, height), side = Math.max(1, long / CELLS), wide = Math.ceil(width / side), high = Math.ceil(height / side), moved = new Float64Array(wide * high * 2), count = new Uint32Array(wide * high), isNear = new Uint8Array(wide * high);
  const by = (at: number): readonly [number, number] => [now.data[at]! - now.data[at + 1]! - was.data[at]! + was.data[at + 1]!, now.data[at + 2]! - now.data[at + 1]! - was.data[at + 2]! + was.data[at + 1]!];
  let own = 0, all = 0;
  for (const { thing: { box, pixels } } of things) {
    for (let p = 0; p < pixels.width * pixels.height; p += 7) if (pixels.data[p * 4 + 3]! > 250) { const x = p % pixels.width, [red, blue] = by((((p - x) / pixels.width + box.top) * width + x + box.left) * 4); own += Math.max(Math.abs(red), Math.abs(blue)); all += 1; }
    const far = long * AROUND;
    for (let y = Math.max(0, Math.floor((box.top - far) / side)); y < Math.min(high, (box.bottom + far) / side); y += 1) for (let x = Math.max(0, Math.floor((box.left - far) / side)); x < Math.min(wide, (box.right + far) / side); x += 1) isNear[y * wide + x] = 1;
  }
  if (own < all * COLOR) return null;
  for (let p = 0; p < width * height; p += 7) { const x = p % width, cell = Math.floor((p - x) / width / side) * wide + Math.floor(x / side), [red, blue] = by(p * 4); moved[cell * 2]! += red; moved[cell * 2 + 1]! += blue; count[cell]! += 1; }
  const { components, labels } = labelComponents(Uint8Array.from(isNear, (near, n) => Number(!near && Math.max(Math.abs(moved[n * 2]!), Math.abs(moved[n * 2 + 1]!)) > COLOR * count[n]!)), wide, high, 4), [most] = [...components].sort((one, other) => other.pixels - one.pixels);
  if (!most || most.pixels < LEAST) return null;
  const at = solidBox(Uint8Array.from(labels, (id) => Number(id === most.id)), wide, 1)!;
  return { left: Math.round(at.left * side), top: Math.round(at.top * side), right: Math.min(width, Math.round(at.right * side)), bottom: Math.min(height, Math.round(at.bottom * side)) };
}

/** Most of that place lies in a thing that was found, and is a good part of it: a sofa that got its color by its number, while only the throw on it was cut out. A spot of color that ran over something is far less of it. */
const WITHIN = 0.8, PART = 0.2;
const isThingItself = (place: Box, { bottom, left, right, top }: Box): boolean => { const both = Math.max(0, Math.min(place.right, right) - Math.max(place.left, left)) * Math.max(0, Math.min(place.bottom, bottom) - Math.max(place.top, top)); return both >= WITHIN * (place.right - place.left) * (place.bottom - place.top) && both >= PART * (right - left) * (bottom - top); };

/** `laid`: where things were laid on the finished picture; `isDrawn`: an image model had a hand in it; `known`: what was found in the photo before the first question. */
export function unaskedIn(wish: string, given: Pixels, made: Pixels, { isDrawn, known = [], laid, things }: { readonly laid: readonly ProgramBoxLaid[] | undefined; readonly things: readonly FoundThing[]; readonly isDrawn: boolean; readonly known?: readonly Box[] }): Unasked[] {
  const photo = asSeen(given), now = asSeen(made), found: Unasked[] = [], isSame = photo.width === now.width && photo.height === now.height, longOf = ({ height, width }: Size): number => Math.max(width, height), shape = (now.width / now.height) / (photo.width / photo.height);
  // The app set it anew itself, and its old place holds something else now: there is nothing to compare, and the person is told.
  if (!things.length || namesAPlace(wish) || laid?.some(({ anew }) => anew)) return found;
  if (Math.abs(shape - 1) > SHAPE) found.push({ why: `The picture has another shape than your photo: ${dimensionText(now.width, now.height)} instead of ${dimensionText(photo.width, photo.height)}.`, box: null });
  let isMoved = false;
  if (laid?.length) for (const { thing, words } of things) {
    const lies = placeNow(thing, now, laid);
    if (!lies) continue;
    const { is, was } = lies, from = longOf(photo), to = longOf(now), by = (is.bottom - is.top) / to / ((was.bottom - was.top) / from), off = Math.abs(shape - 1) > SHAPE ? 0 : Math.hypot((is.left + is.right) / 2 / to - (was.left + was.right) / 2 / from, (is.top + is.bottom) / 2 / to - (was.top + was.bottom) / 2 / from), isSized = Math.abs(by - 1) > SIZE, isOff = off > PLACE;
    if (!isSized && !isOff) continue;
    isMoved = true;
    found.push({ why: `${nameOf(words)} ${isSized ? `is ${Math.round(Math.abs(by - 1) * 100).toString()} % ${by > 1 ? 'larger' : 'smaller'} than in your photo${isOff ? ' and lies at another place' : ''}` : 'lies at another place than in your photo'}.`, box: null });
  }
  if (!isSame || isMoved) return found;
  for (const { thing, words } of things) {
    const before = textureOf(photo, thing);
    if (before.fine > FINE && textureOf(now, thing).share < before.share * TEXTURE) found.push({ why: `${nameOf(words)} is softer than in your photo: its fine texture is gone.`, box: thing.box, isFault: true });
  }
  const elsewhere = isDrawn ? null : colorElsewhere(photo, now, things);
  if (elsewhere && !known.some((one) => isThingItself(elsewhere, one))) found.push({ why: 'Something else changed its color, too.', box: elsewhere });
  return found;
}

/** Behind a measure that nobody who looks has answered for. */
export const NOBODY_SAID = 'Nobody could look whether that belongs to what you asked.';
/** The question about it, for whoever looks at the finished picture beside the wish. Empty where there is none. */
export function askedOfEye(all: readonly Unasked[], { height, width }: Size): string {
  const share = (from: number, to: number, of: number): string => `${Math.round(from / of * 100).toString()} to ${Math.round(to / of * 100).toString()} %`;
  const lines = all.flatMap(({ box, isFault, why }) => (isFault ? [] : [`- ${why}${box ? ` It lies ${share(box.left, box.right, width)} from the left and ${share(box.top, box.bottom, height)} from the top.` : ''}`]));
  return lines.length ? `A program measured this against the photo. It cannot read what they asked:\n${lines.join('\n')}\nRead the wish, in whatever language it is written, and judge whether they asked for that, or whether it comes with what they asked for. Where neither is so, it is a fault.` : '';
}

const isOnePlace = (one: Box, other: Box, { height, width }: Size): boolean => Math.abs(one.left - other.left) + Math.abs(one.top - other.top) + Math.abs(one.right - other.right) + Math.abs(one.bottom - other.bottom) < 0.05 * (width + height);
/** What was cut out of this very photo, the newest first and each place once; not what was cut out to be taken away. */
export function thingsOf({ steps }: Memory, name: string, size: Size): { readonly things: FoundThing[]; readonly isDrawn: boolean } {
  const done = [...steps.values()].filter(({ state }) => state === 'done').reverse(), gone = new Set([...steps.values()].flatMap(({ takes = [] }) => takes)), taken: Box[] = [], things: FoundThing[] = [];
  const cuts = done.flatMap(({ key, made, of, words }) => (of === name && made && 'thing' in made && made.on.width === size.width && made.on.height === size.height ? [{ key, thing: made.thing, words }] : []));
  for (const { key, thing } of cuts) if (gone.has(key)) taken.push(thing.box);
  for (const { thing, words } of cuts) if (![...taken, ...things.map((one) => one.thing.box)].some((box) => isOnePlace(box, thing.box, size))) things.push({ words, thing });
  return { things, isDrawn: done.some(({ tool }) => tool === 'imagine') };
}
