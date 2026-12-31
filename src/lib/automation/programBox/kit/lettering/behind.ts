/** Large words that stand behind a thing of the photo: it stands before their lower part, and every letter is still read. */
import type { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { readColor, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { deskOf, done, inkFor, setBlock, wordsOf, type Free, type Lettered, type Letters } from './lettering';
import { apartOf } from './paint';
import { marginOf, meet, type Found } from './place';
import { breaksOf, type Block } from './type';

/** Of the photo: as wide as the words get, the narrowest they may, and the highest. */
const WIDEST = 0.94, NARROWEST = 0.42, HIGHEST = 0.46, /** Letters lower than this, of its longer side, are not large, and what stands before them hides them. */ LOWEST = 0.055;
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

/** The photo with the ground carried on, row by row, where the thing stands: by this it is told how light and how calm the ground of the words is. */
function withoutIt(photo: Picture, { data: cover }: Mask): Picture {
  const { height, width } = photo, data = new Uint8ClampedArray(photo.data);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (cover[y * width + x]! < HELD) continue;
    let end = x;
    while (end < width && cover[y * width + end]! >= HELD) end += 1;
    const [from, to] = [Math.max(0, x - BESIDE), Math.min(width - 1, end - 1 + BESIDE)].map((at) => (y * width + at) * 4) as [number, number], isLeft = x > 0, isRight = end < width;
    for (let at = x; at < end; at += 1) { const share = isLeft && isRight ? (at - x + 1) / (end - x + 1) : isLeft ? 0 : 1; if (isLeft || isRight) for (let c = 0; c < 3; c += 1) data[(y * width + at) * 4 + c] = photo.data[from + c]! + (photo.data[to + c]! - photo.data[from + c]!) * share; }
    x = end;
  }
  return { ...photo, data };
}
/** From here on a pixel is the thing's; and so far beside it lies the ground without its soft rim. */
const HELD = 24, BESIDE = 3;

export interface Behind extends Pick<Free, 'apart' | 'color' | 'keep'> { /** What stands before the words, and what else does where they reach it. */ readonly behind: Mask; readonly others?: readonly Mask[]; readonly bold?: boolean }
export function behindThing(letters: Letters, photo: Picture, text: string | readonly (string | readonly string[])[], { apart, behind: main, bold = true, color, keep = [], others = [] }: Behind): Lettered {
  const called = 'text', behind = others.reduce((all, one) => all.join(one), main), bare = withoutIt(photo, behind), desk = deskOf(letters, bare, { keep, ...(apart ? { apart } : {}) }, called), { height, width } = photo, thing = main.box, margin = marginOf(photo) * 0.5;
  const rows = Array.isArray(text) ? (text as readonly (string | readonly string[])[]).map((one) => wordsOf(typeof one === 'string' ? one : one.join(' '), called)) : null, breaks = rows ? [rows] : breaksOf(wordsOf(text as string, called), 2);
  const blocks = breaks.map((lines) => desk.type.block(lines.map((one) => ({ gap: 0, cells: [{ text: one, size: 1, weight: bold ? 700 : 500 }] })), 'center'));
  let best: { readonly found: Found; readonly score: number } | null = null;
  for (const block of blocks) for (let share = WIDEST; share >= NARROWEST; share *= 0.95) {
    const unit = Math.min(width * share / block.width, height * HIGHEST / block.height), w = block.width * unit, h = block.height * unit, middle = (thing.left + thing.right) / 2;
    if (unit < Math.max(width, height) * LOWEST) break;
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
  // The thing goes back over them, as soft at its rim as it was; where nothing was written the photo is untouched.
  const two = apartOf.get(desk.out), back = (now: Picture): void => {
    for (let p = 0; p < behind.data.length; p += 1) {
      const much = behind.data[p]! / 255, at = p * 4;
      if (!much) continue;
      const isBare = [0, 1, 2, 3].every((c) => now.data[at + c] === bare.data[at + c]);
      for (let c = 0; c < 4; c += 1) now.data[at + c] = isBare ? photo.data[at + c]! : now.data[at + c]! + (photo.data[at + c]! - now.data[at + c]!) * much;
    }
  };
  back(desk.out);
  if (two) { back(two.under); for (let p = 0; p < behind.data.length; p += 1) two.over.data[p * 4 + 3] = two.over.data[p * 4 + 3]! * (1 - behind.data[p]! / 255); }
  return done(desk, [found]);
}
/** Said in the words of a line by whoever called (photoChain.ts). */
export class NoRoomBehind extends Error { constructor() { super('The words have no room behind it where each letter is still read.'); } }
