/**
 * An outline drawn by eye says which thing goes; where that thing ends, the free finder on this device sees better. Its line takes the
 * outline's place only where both mean the same thing: it goes no farther from it than an eye is off.
 */
import { cut, scaled } from '@/lib/automation/askChain/picture';
import { NoAnswer, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { roomy } from '@/lib/automation/cutTool/found';
import { grown } from '@/lib/automation/cutTool/grown';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import type { ToolPorts } from './contract';

/** The part it sees, in pixels of its long side, and the room around the outline. */
const SEES = 1008, ROOM = 0.3;
/** An eye is off by so much of the photo's long side; so much of the outline lies within that of what is seen, and what is seen is so much of it at least. */
const OFF = 0.018, REACHED = 0.85, LEAST = 0.4;
/** The free finder's cover from which a place is thing, of 255. */
const SOLID = 96;
/** And from which it is surely another one. */
const SURE = 200;
/** A piece smaller than this share of the thing is a crumb. */
const CRUMB = 0.002;

/** `beside`: other things near by that stand out like it. Nobody named them, and they stay. */
export interface Traced { readonly thing: Uint8Array; readonly beside: Uint8Array }
/** `mark`: 1 inside of one outline. The same, as exact as the free finder sees it; null where it sees another thing, or none. */
export async function tracedMark(photo: Pixels, mark: Uint8Array, { cutout }: Pick<ToolPorts, 'cutout'>, signal: AbortSignal): Promise<Traced | null> {
  const { height, width } = photo, box = { left: width, top: height, right: 0, bottom: 0 };
  mark.forEach((is, p) => { if (is) { const x = p % width, y = Math.floor(p / width); box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); } });
  if (box.right <= box.left) return null;
  const area: Box = roomy(box, ROOM, photo), part = cut(photo, area), small = scaled(part, SEES), by = small.width / part.width, off = Math.max(3, Math.round(OFF * Math.max(width, height) * by));
  const at = (p: number): number => (area.top + Math.min(part.height - 1, Math.floor((Math.floor(p / small.width) + 0.5) / by))) * width + area.left + Math.min(part.width - 1, Math.floor((p % small.width + 0.5) / by));
  const drawn = Uint8Array.from({ length: small.width * small.height }, (_, p) => mark[at(p)]!), near = grown(drawn, small.width, small.height, off), count = (one: Uint8Array): number => one.reduce((sum, is) => sum + is, 0);
  const isAlike = (seen: Uint8Array): boolean => {
    const beside = grown(seen, small.width, small.height, off);
    return drawn.reduce((sum, is, p) => sum + (is & beside[p]!), 0) >= REACHED * count(drawn) && count(seen) >= LEAST * count(drawn);
  };
  // It takes all that stands out for one thing: only what lies at the outline counts.
  const cover = await cutout(small, signal).catch((error: unknown) => { if (signal.aborted || !(error instanceof NoAnswer)) throw error; return null; });
  if (!cover) return null;
  const found = Uint8Array.from<number>(cover, (value, p) => (value >= SOLID && near[p] ? 1 : 0));
  signal.throwIfAborted();
  if (!isAlike(found)) return null;
  const { components, labels } = labelComponents(found, small.width, small.height), least = CRUMB * count(found), crumbs = new Set(components.filter(({ pixels }) => pixels < least).map(({ id }) => id)), out = new Uint8Array(mark.length), beside = new Uint8Array(mark.length);
  for (let y = area.top; y < area.bottom; y += 1) for (let x = area.left; x < area.right; x += 1) { const p = Math.min(small.height - 1, Math.floor((y - area.top + 0.5) * by)) * small.width + Math.min(small.width - 1, Math.floor((x - area.left + 0.5) * by)); if (found[p] && !crumbs.has(labels[p]!)) out[y * width + x] = 1; else if (cover[p]! >= SURE && !near[p]) beside[y * width + x] = 1; }
  return { thing: out, beside };
}
