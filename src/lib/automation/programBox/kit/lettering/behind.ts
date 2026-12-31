/** Large words that stand behind a thing of the photo: it stands before their lower part, and every letter is still read. */
import type { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { readColor, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { deskOf, done, inkFor, setBlock, wordsOf, type Free, type Lettered, type Letters } from './lettering';
import { apartOf } from './paint';
import { marginOf, meet, type Found } from './place';
import { breaksOf, type Block } from './type';

/** Of the photo: as wide as the words get, the narrowest they may, and the highest. */
const WIDEST = 0.94, NARROWEST = 0.42, HIGHEST = 0.46;
/** So much of the height of the words lies behind the thing, the best first; less than `REALLY` of them covered is not behind. */
const COVERED = [0.36, 0.3, 0.42, 0.24, 0.5, 0.18, 0.58, 0.12], REALLY = 0.03;
/** Of each letter this much is seen, and of its upper third nearly all. */
const SEEN = 0.42, SEEN_ABOVE = 0.85, ACROSS = 6, DOWN = 12;

/** The least that is seen of any letter there; 0 where the upper part of one is covered. `covered`: how much of all of them is. */
function seenAt({ data, height, width }: Mask, { pieces }: Block, unit: number, left: number, top: number): { readonly least: number; readonly covered: number } {
  let least = 1, hidden = 0, all = 0;
  for (const { base, ink, size, text, x } of pieces) {
    const letters = [...text], wide = (ink.right - ink.left) * size / letters.length, high = (ink.up + ink.down) * size;
    for (const [n, letter] of letters.entries()) {
      if (!letter.trim()) continue;
      let above = 0, own = 0;
      for (let v = 0; v < DOWN; v += 1) for (let u = 0; u < ACROSS; u += 1) {
        const px = Math.round(left + (x + ink.left * size + (n + (u + 0.5) / ACROSS) * wide) * unit), py = Math.round(top + (base - ink.up * size + (v + 0.5) / DOWN * high) * unit), is = px >= 0 && py >= 0 && px < width && py < height && data[py * width + px]! > 127;
        if (is) { own += 1; if (v < DOWN / 3) above += 1; }
      }
      all += ACROSS * DOWN; hidden += own;
      least = Math.min(least, 1 - own / (ACROSS * DOWN), above > ACROSS * DOWN / 3 * (1 - SEEN_ABOVE) ? 0 : 1);
    }
  }
  return { least, covered: hidden / Math.max(1, all) };
}

export interface Behind extends Pick<Free, 'apart' | 'color' | 'keep'> { /** What stands before the words. */ readonly behind: Mask; readonly bold?: boolean }
export function behindThing(letters: Letters, photo: Picture, text: string | readonly (string | readonly string[])[], { apart, behind, bold = true, color, keep = [] }: Behind): Lettered {
  const called = 'text', desk = deskOf(letters, photo, { keep, ...(apart ? { apart } : {}) }, called), { height, width } = photo, thing = behind.box, margin = marginOf(photo) * 0.5;
  const rows = Array.isArray(text) ? (text as readonly (string | readonly string[])[]).map((one) => wordsOf(typeof one === 'string' ? one : one.join(' '), called)) : null, breaks = rows ? [rows] : breaksOf(wordsOf(text as string, called), 2);
  const blocks = breaks.map((lines) => desk.type.block(lines.map((one) => ({ gap: 0, cells: [{ text: one, size: 1, weight: bold ? 700 : 500 }] })), 'center'));
  let best: { readonly found: Found; readonly score: number } | null = null;
  for (const block of blocks) for (let share = WIDEST; share >= NARROWEST; share *= 0.95) {
    const unit = Math.min(width * share / block.width, height * HIGHEST / block.height), w = block.width * unit, h = block.height * unit, middle = (thing.left + thing.right) / 2;
    for (const [n, under] of COVERED.entries()) for (const center of [width / 2, middle]) {
      const left = Math.min(width - margin - w, Math.max(margin, center - w / 2)), top = Math.max(margin, thing.top + under * h - h), box = { left, top, right: left + w, bottom: top + h };
      if (box.bottom > height - margin || desk.keep.some((one) => meet(one, box))) continue;
      const { covered, least } = seenAt(behind, block, unit, left, top);
      if (least < SEEN || covered < REALLY) continue;
      const score = Math.sqrt(w * h) / Math.sqrt(width * height) * (1 - n * 0.01) + least * 0.05;
      if (!best || score > best.score) best = { found: { ...box, block, unit }, score };
    }
  }
  if (!best) throw new NoRoomBehind();
  const { found } = best, { ink } = inkFor(desk, found, color ? readColor(color) : undefined);
  setBlock(desk, found, found.left, found.top, ink);
  // The thing goes back over them, as soft at its rim as it was.
  const two = apartOf.get(desk.out), { data } = desk.out;
  for (let p = 0; p < behind.data.length; p += 1) {
    const much = behind.data[p]! / 255, at = p * 4;
    if (!much) continue;
    for (let c = 0; c < 4; c += 1) data[at + c] = data[at + c]! + (photo.data[at + c]! - data[at + c]!) * much;
    if (two) { two.over.data[at + 3] = two.over.data[at + 3]! * (1 - much); for (let c = 0; c < 4; c += 1) two.under.data[at + c] = two.under.data[at + c]! + (photo.data[at + c]! - two.under.data[at + c]!) * much; }
  }
  return done(desk, [found]);
}
/** Said in the words of a line by whoever called (photoChain.ts). */
export class NoRoomBehind extends Error { constructor() { super('The words have no room behind it where each letter is still read.'); } }
