/** What a finder saw of a thing in a part of the photo, and what can be done with it before its rim is drawn: only what is meant, its openings, and how far two looks are the same. */
import { within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';

import { boxed, chosenOf, eachRun, filledIn, grownRuns, less, moved, outsideOf, partsOf, pixelsIn, runsOf, type Runs } from './runs';

export interface Found { readonly area: Box; readonly cover: Uint8Array; /** The long side of the grid it was found on. */ readonly grid: number; readonly loose: number; /** The share of it that the finder saw through and its colors filled. */ readonly filled?: number; /** Another finder saw something with it that was left out. */ readonly isLeftOut?: boolean }

/** A part this small beside the largest is a crumb; and so much of a part must lie in the box to be meant. */
const CRUMB = 0.004, MEANT = 0.5;
/** Openings smaller than this share of the thing are doubts of the finder, not holes. */
const PINHOLE = 0.0004;
/** An opening smaller than this share of the thing is a doubt of the finder; so near to the ground's color, in levels, it is ground, and a single pixel must be nearer; and gaps of so many steps of the grid in what is around it are the finder's. */
const OPENING = 0.001, LIKE_GROUND = 26, JUST_GROUND = 8, GAP = 2;

/** The free finder's own grid: steps of the outline are as large as one of its cells. */
export const FINDER_GRID = 1024;

export const roomy = (box: Box, by: number, photo: Size): Box => { const x = (box.right - box.left) * by, y = (box.bottom - box.top) * by; return within({ left: box.left - x, top: box.top - y, right: box.right + x, bottom: box.bottom + y }, photo); };

/** Of what was found only what lies in the box; crumbs go, and pinholes are closed. `least`: from which share of the largest part on another one is no crumb. */
export function meant(raw: Uint8Array, area: Box, asked: Box, least = CRUMB): { readonly cover: Uint8Array; readonly loose: number } | null {
  const width = area.right - area.left, height = area.bottom - area.top;
  if (raw.length !== width * height) return null;
  const on = runsOf(raw, width, height, 128), all = partsOf(on, 1), inBox = new Uint32Array(all.parts.length + 1), left = Math.max(area.left, asked.left) - area.left, right = Math.min(area.right, asked.right) - area.left, top = Math.max(area.top, asked.top) - area.top, bottom = Math.min(area.bottom, asked.bottom) - area.top;
  eachRun(on, (from, end, run) => { const y = Math.floor(from / width), x = from - y * width; if (y >= top && y < bottom) inBox[all.ids[run]!]! += Math.max(0, Math.min(right, x + end - from) - Math.max(left, x)); });
  const mine = all.parts.filter(({ id, pixels }) => inBox[id]! >= pixels * MEANT), largest = mine.reduce((most, { pixels }) => Math.max(most, pixels), 0);
  if (largest < 24) return null;
  const kept = new Set(mine.filter(({ pixels }) => pixels >= largest * least).map(({ id }) => id)), isKept = chosenOf(on, all, ({ id }) => kept.has(id)), cover = new Uint8Array(raw.length);
  eachRun(less(grownRuns(isKept, farFrom(width, height)), less(on, isKept)), (from, end) => { cover.set(raw.subarray(from, end), from); });
  const open = runsOf(cover, width, height, 128, true);
  filledIn(cover, chosenOf(open, partsOf(open, 0), ({ pixels, touchesFrame }) => !touchesFrame && pixels < largest * PINHOLE), 255);
  return { cover, loose: all.parts.length - kept.size };
}
/** What fades out so near beside a part that stays belongs to it; a haze farther away does not. */
const farFrom = (width: number, height: number): number => Math.max(3, Math.round(Math.max(width, height) * 0.02));
/** What lies in a ring or a handle is all around it thing, and colors alone take it for one: where each look of the model saw an opening and the ground's own color shows, it is open. White print on white paper is ground to one look, not to both. */
export function openIn({ area: at, cover: seen, grid }: Found, part: Pixels, area: Box, asked: Box): Uint8Array {
  // A thin chain has gaps in the model's eyes: they are closed before one asks what it encloses.
  const width = at.right - at.left, height = at.bottom - at.top, gap = Math.ceil(GAP * Math.max(width, height) / grid), on = runsOf(seen, width, height, 128), open = outsideOf(grownRuns(on, gap)), all = partsOf(open, 0), most = pixelsIn(on), dx = at.left - area.left, dy = at.top - area.top;
  const large = all.parts.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels > most * OPENING), outside = outsideOf(boxed({ left: asked.left - area.left, top: asked.top - area.top, right: asked.right - area.left, bottom: asked.bottom - area.top }, part)), sumOf = (one: Runs): number[] => { let r = 0, g = 0, b = 0; eachRun(one, (from, end) => { for (let i = from * 4; i < end * 4; i += 4) { r += part.data[i]!; g += part.data[i + 1]!; b += part.data[i + 2]!; } }); return [r, g, b, pixelsIn(one)]; };
  const sums = large.map((one) => { const mine = moved(chosenOf(open, all, ({ id }) => id === one.id), dx, dy, part.width, part.height), sum = sumOf(mine); return { id: one.id, mine, sum }; }), around = sumOf(sums.reduce((left, { mine }) => less(left, mine), outside)), [r, g, b] = [0, 1, 2].map((c) => around[c]! / around[3]!) as [number, number, number], out = new Uint8Array(part.width * part.height);
  if (!around[3]) return out;
  const same = new Set(sums.filter(({ sum }) => Math.max(...[r, g, b].map((mean, c) => Math.abs(sum[c]! / sum[3]! - mean))) < LIKE_GROUND).map(({ id }) => id)), inside = grownRuns(chosenOf(open, all, ({ id }) => same.has(id)), gap + 1), beside = less(grownRuns(on, gap * 2), inside), seenAt = (p: number): number => { const x = p % part.width; return seen[((p - x) / part.width - dy) * width + x - dx]!; };
  eachRun(moved(inside, dx, dy, part.width, part.height), (from, end) => { for (let p = from; p < end; p += 1) if (seenAt(p) < 128) out[p] = 1; });
  // The links of a chain are too small for an opening of their own: close to it, what has just the ground's color is ground.
  eachRun(moved(beside, dx, dy, part.width, part.height), (from, end) => { for (let p = from; p < end; p += 1) if (Math.abs(part.data[p * 4]! - r) < JUST_GROUND && Math.abs(part.data[p * 4 + 1]! - g) < JUST_GROUND && Math.abs(part.data[p * 4 + 2]! - b) < JUST_GROUND && seenAt(p) < 64) out[p] = 1; });
  return out;
}
/** The share of what either has that both have. What is thinner than a step of the grids they were found on is no difference: a chain is a few pixels wide. */
export function sameAs(one: Found, other: Found): number {
  const all: Box = { left: Math.min(one.area.left, other.area.left), top: Math.min(one.area.top, other.area.top), right: Math.max(one.area.right, other.area.right), bottom: Math.max(one.area.bottom, other.area.bottom) }, solid = ({ area, cover }: Found): Runs => moved(runsOf(cover, area.right - area.left, area.bottom - area.top, 128), area.left - all.left, area.top - all.top, all.right - all.left, all.bottom - all.top);
  const step = Math.ceil(1.5 * Math.max(...[one, other].map(({ area, grid }) => Math.max(area.right - area.left, area.bottom - area.top) / grid))), a = solid(one), b = solid(other), either = pixelsIn(a) + pixelsIn(less(b, a)), apart = pixelsIn(less(a, grownRuns(b, step))) + pixelsIn(less(b, grownRuns(a, step)));
  return either ? 1 - apart / either : 0;
}
