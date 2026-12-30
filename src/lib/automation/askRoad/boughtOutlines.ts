/** Outlines an image model drew and somebody paid for. One thing in one photo has one: other words for it, or another box around it, buy no second. */
import { boxOf } from '@/lib/automation/askChain/picture';
import type { Box } from '@/lib/automation/askChain/types';

export interface BoughtOutline {
  readonly asked: Box;
  readonly words: string;
  /** The place in the photo that was sent, and what the thing covers of it; null when nothing could be read from what came back. */
  readonly area: Box;
  readonly cover: Uint8Array | null;
}
/** Of one photo. */
export interface BoughtOutlines {
  /** The one of the thing asked for here; `reaches`: where a free look saw it. */
  readonly of: (asked: Box, reaches: Box | null, words: string) => BoughtOutline | null;
  readonly add: (one: BoughtOutline) => void;
}

const size = ({ bottom, left, right, top }: Box): number => Math.max(0, right - left) * Math.max(0, bottom - top);
const both = (one: Box, other: Box): number => size({ left: Math.max(one.left, other.left), top: Math.max(one.top, other.top), right: Math.min(one.right, other.right), bottom: Math.min(one.bottom, other.bottom) });
/** 1 for the same place, 0 for two that do not touch. */
const alike = (one: Box, other: Box): number => { const shared = both(one, other); return shared / Math.max(1, size(one) + size(other) - shared); };
/** Whether two boxes may be about one thing: such cut-outs are never bought side by side. */
export const mayBeOne = (one: Box, other: Box): boolean => both(one, other) >= Math.min(size(one), size(other)) / 2;

/** A box has air around its thing; what a free look saw has none. */
const AROUND = 0.4, SEEN = 0.5;
const plainly = (words: string): string => words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function boughtIn(all: BoughtOutline[]): BoughtOutlines {
  return {
    add: (one) => { all.push(one); },
    of: (asked, reaches, words) => all.find((one) => {
      const wide = one.area.right - one.area.left, at = one.cover && boxOf(one.cover, wide);
      if (plainly(one.words) === plainly(words) && mayBeOne(one.asked, asked)) return true;
      if (!at) return alike(one.asked, asked) >= SEEN;
      const lies: Box = { left: at.left + one.area.left, top: at.top + one.area.top, right: at.right + one.area.left, bottom: at.bottom + one.area.top };
      return alike(lies, asked) >= AROUND || (reaches !== null && alike(lies, reaches) >= SEEN);
    }) ?? null,
  };
}

/** What it covers of another part of the same photo. */
export function coverOf({ area, cover }: BoughtOutline, part: Box): Uint8Array | null {
  if (!cover) return null;
  const wide = part.right - part.left, from = area.right - area.left, out = new Uint8Array(wide * (part.bottom - part.top)), left = Math.max(area.left, part.left), right = Math.min(area.right, part.right);
  if (right > left) for (let y = Math.max(area.top, part.top); y < Math.min(area.bottom, part.bottom); y += 1) out.set(cover.subarray((y - area.top) * from + left - area.left, (y - area.top) * from + right - area.left), (y - part.top) * wide + left - part.left);
  return out;
}
