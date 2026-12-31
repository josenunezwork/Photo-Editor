/** What a finder saw of a thing in a part of the photo, and what can be done with it before its rim is drawn: only what is meant, its openings, and how far two looks are the same. */
import { within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';

import { grown } from './grown';
import { atLeast, below, labelComponents, maskOf } from './labelled';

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

/** Of what was found only what lies in the box; crumbs go, and pinholes are closed. */
export function meant(raw: Uint8Array, area: Box, asked: Box): { readonly cover: Uint8Array; readonly loose: number } | null {
  const width = area.right - area.left, height = area.bottom - area.top;
  if (raw.length !== width * height) return null;
  const { components, labels } = labelComponents(atLeast(raw, 128), width, height), inBox = new Uint32Array(components.length + 1);
  for (let y = Math.max(area.top, asked.top); y < Math.min(area.bottom, asked.bottom); y += 1) for (let x = Math.max(area.left, asked.left), end = Math.min(area.right, asked.right), p = (y - area.top) * width + x - area.left; x < end; x += 1, p += 1) inBox[labels[p]!]! += 1;
  const mine = components.filter(({ id, pixels }) => inBox[id]! >= pixels * MEANT), largest = Math.max(0, ...mine.map(({ pixels }) => pixels));
  if (largest < 24) return null;
  const kept = new Set(mine.filter(({ pixels }) => pixels >= largest * CRUMB).map(({ id }) => id)), cover = raw.slice(), isKept = maskOf(labels, kept, components), near = grownNear(isKept, width, height);
  for (let p = 0; p < cover.length; p += 1) if (labels[p] ? !isKept[p] : !near[p]) cover[p] = 0;
  const open = labelComponents(below(cover, 128), width, height, 4), small = new Set(open.components.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels < largest * PINHOLE).map(({ id }) => id));
  if (small.size) { const isSmall = maskOf(open.labels, small, open.components); for (let p = 0; p < cover.length; p += 1) if (isSmall[p]) cover[p] = 255; }
  return { cover, loose: components.length - kept.size };
}
/** What fades out beside a part that stays belongs to it; a haze farther away does not. */
export function nearTo(labels: Int32Array, kept: ReadonlySet<number>, width: number, height: number): Uint8Array {
  return grownNear(Uint8Array.from(labels, (id) => Number(kept.has(id))), width, height);
}
const grownNear = (kept: Uint8Array, width: number, height: number): Uint8Array => grown(kept, width, height, Math.max(3, Math.round(Math.max(width, height) * 0.02)));
/** What lies in a ring or a handle is all around it thing, and colors alone take it for one: where each look of the model saw an opening and the ground's own color shows, it is open. White print on white paper is ground to one look, not to both. */
export function openIn({ area: at, cover: seen, grid }: Found, part: Pixels, area: Box, asked: Box): Uint8Array {
  // A thin chain has gaps in the model's eyes: they are closed before one asks what it encloses.
  const width = at.right - at.left, height = at.bottom - at.top, gap = Math.ceil(GAP * Math.max(width, height) / grid), open = labelComponents(grown(atLeast(seen, 128), width, height, gap).map((value) => 1 - value), width, height, 4);
  const most = seen.reduce((n, value) => n + Number(value >= 128), 0), sums = new Map(open.components.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels > most * OPENING).map(({ id }) => [id, [0, 0, 0, 0]])), around = [0, 0, 0, 0];
  const each = (visit: (p: number, there: number, isOutside: boolean) => void): void => { for (let y = area.top; y < area.bottom; y += 1) for (let x = area.left; x < area.right; x += 1) visit((y - area.top) * part.width + x - area.left, x >= at.left && x < at.right && y >= at.top && y < at.bottom ? (y - at.top) * width + x - at.left : -1, x < asked.left || x >= asked.right || y < asked.top || y >= asked.bottom); };
  each((p, there, isOutside) => { const sum = sums.get(there < 0 ? 0 : open.labels[there]!) ?? (isOutside ? around : null); if (sum) { for (let c = 0; c < 3; c += 1) sum[c]! += part.data[p * 4 + c]!; sum[3]! += 1; } });
  const isGround = (p: number): boolean => around[3]! > 0 && [0, 1, 2].every((c) => Math.abs(part.data[p * 4 + c]! - around[c]! / around[3]!) < JUST_GROUND), same = new Set([...sums].filter(([, sum]) => around[3]! > 0 && Math.max(...[0, 1, 2].map((c) => Math.abs(sum[c]! / sum[3]! - around[c]! / around[3]!))) < LIKE_GROUND).map(([id]) => id));
  const inside = grown(maskOf(open.labels, same, open.components), width, height, gap + 1), beside = grown(atLeast(seen, 128), width, height, gap * 2);
  const out = new Uint8Array(part.width * part.height);
  // The links of a chain are too small for an opening of their own: close to it, what has just the ground's color is ground.
  each((p, there) => { if (there >= 0 && (inside[there] ? seen[there]! < 128 : beside[there] && seen[there]! < 64 && isGround(p))) out[p] = 1; });
  return out;
}
/** The share of what either has that both have. What is thinner than a step of the grids they were found on is no difference: a chain is a few pixels wide. */
export function sameAs(one: Found, other: Found): number {
  const all: Box = { left: Math.min(one.area.left, other.area.left), top: Math.min(one.area.top, other.area.top), right: Math.max(one.area.right, other.area.right), bottom: Math.max(one.area.bottom, other.area.bottom) }, width = all.right - all.left, height = all.bottom - all.top;
  const solid = ({ area, cover }: Found): Uint8Array => { const out = new Uint8Array(width * height), wide = area.right - area.left; for (let y = 0, p = 0; p < cover.length; y += 1) for (let x = 0, at = (y + area.top - all.top) * width + area.left - all.left; x < wide; x += 1, p += 1, at += 1) if (cover[p]! >= 128) out[at] = 1; return out; };
  const step = Math.ceil(1.5 * Math.max(...[one, other].map(({ area, grid }) => Math.max(area.right - area.left, area.bottom - area.top) / grid))), a = solid(one), b = solid(other), nearA = grown(a, width, height, step), nearB = grown(b, width, height, step);
  let apart = 0, either = 0;
  for (let p = 0; p < a.length; p += 1) { if (a[p] || b[p]) either += 1; if ((a[p] && !nearB[p]) || (b[p] && !nearA[p])) apart += 1; }
  return either ? 1 - apart / either : 0;
}
