/**
 * Where an outline is soft by nature, as fur and hair are. There it is no single line that could waver or miss an edge of the photo; only what it stands in can hide
 * its foot. The desk tells it in the same way (desktop/python/cg/edges.py). One finder alone that cuts long hair short leaves the same soft line as a right one:
 * so it takes two that drew the same hair.
 */
import { boxOf } from '@/lib/automation/askChain/picture';
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { evenOut } from '@/lib/selection/subjectEdge';

import { grown } from './grown';
import { atLeast, labelComponents } from './labelled';
import { shrunk } from './small';

/** The long side of the copy of the thing on which it is told, and the room round it, as a share of that side. */
const LOOKED = 768, ROOM = 0.04;
/** Half the widths of the two turns by which the cover is evened, and by which what lies near is gathered. */
const EVENED = 11, GATHERED = 14;
/** From so many undecided pixels for each pixel of the evened outline on it is soft: a clean line has up to 1.8. So much of all of it must be soft, and so much of a stretch. */
const SOFT = 1.9, SOME = 0.12, HERE = 0.2;
/** What a thing stands on, as a share of its height. */
const FOOT = 0.05;
/** Two finders draw the same hair up to so far apart, in pixels of a copy of 1200, at so much of a stretch. */
const APART = 15, MOSTLY = 0.8;
/** Farther out than this, what the other one has, as faint as this of 255, are strands that the cut lost: from this share of the thing on. */
const PAST = 12, FAINT = 48, LOST = 0.01;
/** A pocket between two tufts is no larger than this share of the thing, and its own rim reaches so far, in pixels of the copy. */
const POCKET = 0.001, ITS_RIM = 4;
/** So much of the fur round it differs by so many levels from the ground in it, in the channel that differs most: a pale bar beside its own shade does not, and a pocket that does not hardly shows. */
const ROUND_IT = 0.75, UNLIKE = 55, FURRY = 200;

/** Whether a stretch of the outline is hair, by its pixels in the copy that `cover` is made for. */
export function hairRim(cover: Uint8Array, { height, width }: Size): (cells: readonly number[]) => boolean {
  const box = boxOf(cover, width), never = (): boolean => false;
  if (!box) return never;
  const room = Math.ceil(Math.max(box.right - box.left, box.bottom - box.top) * ROOM), left = Math.max(0, box.left - room), top = Math.max(0, box.top - room), size: Size = { width: Math.min(width, box.right + room) - left, height: Math.min(height, box.bottom + room) - top }, part = new Uint8Array(size.width * size.height);
  for (let y = 0; y < size.height; y += 1) part.set(cover.subarray((top + y) * width + left, (top + y) * width + left + size.width), y * size.width);
  const by = Math.min(1, LOOKED / Math.max(size.width, size.height)), small = shrunk(part, size, LOOKED), w = Math.max(1, Math.round(size.width * by)), h = small.length / w;
  const twice = (plane: Float32Array, radius: number): Float32Array => evenOut(evenOut(plane, w, h, radius), w, h, radius), evened = twice(Float32Array.from(small, (value) => value / 255), EVENED), slope = new Float32Array(w * h);
  // Summed up across the outline the slope is one for each pixel of length, whichever way the outline runs.
  for (let y = 0, p = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, p += 1) slope[p] = Math.hypot(evened[y * w + Math.min(w - 1, x + 1)]! - evened[y * w + Math.max(0, x - 1)]!, evened[Math.min(h - 1, y + 1) * w + x]! - evened[Math.max(0, y - 1) * w + x]!) / 2;
  const lines = twice(slope, GATHERED), undecided = twice(Float32Array.from(small, (value) => 1 - Math.abs(2 * value / 255 - 1)), GATHERED), isSoft = (p: number): boolean => undecided[p]! > lines[p]! * SOFT;
  let all = 0, soft = 0;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) { const p = y * w + x; if (evened[p]! > 0.5 && [p - 1, p + 1, p - w, p + w].some((q) => evened[q]! <= 0.5)) { all += 1; soft += Number(isSoft(p)); } }
  if (soft < all * SOME || !soft) return never;
  const foot = box.bottom - (box.bottom - box.top) * FOOT, at = (p: number): number => Math.min(h - 1, Math.floor((Math.floor(p / width) - top) * by)) * w + Math.min(w - 1, Math.floor((p % width - left) * by));
  return (cells) => cells.length > 0 && cells.every((p) => Math.floor(p / width) < foot) && cells.filter((p) => isSoft(at(p))).length >= cells.length * HERE;
}

/** Whether a stretch is hair, and `other`, a cover of the same thing by another finder, has the same hair there and no more of it farther out. */
export function sharedHair(cover: Uint8Array, other: Uint8Array, size: Size): (cells: readonly number[]) => boolean {
  const { height, width } = size, own = atLeast(cover, 128), past = grown(own, width, height, PAST);
  let lost = 0, all = 0;
  for (let p = 0; p < own.length; p += 1) { all += own[p]!; lost += Number(!past[p] && other[p]! >= FAINT); }
  if (lost > all * LOST) return () => false;
  const isHair = hairRim(cover, size), theirs = atLeast(other, 128), line = theirs.map((value, p) => Number(value && !(theirs[p - 1] && theirs[p + 1] && theirs[p - width] && theirs[p + width]))), near = grown(line, width, height, APART);
  return (cells) => isHair(cells) && cells.reduce((sum, p) => sum + near[p]!, 0) >= cells.length * MOSTLY;
}

/** Of places inside a cut that have the color of the ground, those between two tufts, each with its rim: two finders fill them as one does. 1 in a mask as large as `cover`. */
export function pocketsInHair(cells: readonly number[], cover: Uint8Array, photo: Pixels): Uint8Array {
  const { height, width } = photo, on = new Uint8Array(cover.length);
  if (!cells.length) return on;
  for (const p of cells) on[p] = 1;
  const isHair = hairRim(cover, photo), most = atLeast(cover, 128).reduce((sum, value) => sum + value, 0) * POCKET, { components, labels } = labelComponents(on, width, height), places = components.map((): number[] => []);
  for (const p of cells) places[labels[p]! - 1]!.push(p);
  on.fill(0);
  for (const place of places) if (place.length <= most && isHair(place) && isPlain(place, cover, photo)) for (const p of place) on[p] = 1;
  return grown(on, width, height, ITS_RIM);
}
/** Whether a place stands out from the fur round it. */
function isPlain(place: readonly number[], cover: Uint8Array, { data, height, width }: Pixels): boolean {
  const around = (by: number): Set<number> => {
    const out = new Set<number>();
    for (const p of place) for (let y = Math.max(0, Math.floor(p / width) - by), last = Math.min(height - 1, Math.floor(p / width) + by); y <= last; y += 1) for (let x = Math.max(0, p % width - by); x <= Math.min(width - 1, p % width + by); x += 1) out.add(y * width + x);
    return out;
  };
  const near = around(1), fur = [...around(ITS_RIM)].filter((p) => !near.has(p) && cover[p]! >= FURRY), mean = [0, 1, 2].map((c) => place.reduce((sum, p) => sum + data[p * 4 + c]!, 0) / place.length);
  return fur.filter((p) => mean.some((value, c) => Math.abs(data[p * 4 + c]! - value) >= UNLIKE)).length >= Math.max(1, fur.length * ROUND_IT);
}
