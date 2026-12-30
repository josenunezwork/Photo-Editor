/**
 * How a changed photo's light moved: all of it, or the ground alone while the thing on it kept its own. One number for the whole
 * cannot tell a dark picture from a good one on a new ground.
 */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Pixels } from '@/lib/automation/askChain/types';

export interface LightMoved {
  /** Of 255, in the middle of all places: a part that was changed does not move it. */
  readonly by: number;
  /** A part in one piece has its old light, though a photo that moved as a whole would show it there. */
  readonly isInPart: boolean;
  /** So far a part in one piece moved the other way; 0 when none did. */
  readonly against: number;
  /** The sides of the picture belong to what moved. */
  readonly isGround: boolean;
}

/** Every so many pixels one is read; so many cells along the long side. */
const EACH = 7, CELLS = 64;
/** What is as dark as this before and after shows no change of the light. */
const NIGHT = 24;
/** A cell tells something only where the whole's move would show by so much. It has its old light within so many steps, and within this share of that move. */
const SHOWS = 4, STEPS = 3, KEPT = 0.35;
/** So much of the picture is a thing, and no accident; from so many steps on it moved. */
const LEAST_THING = 0.01, MOVED = 5;

const middleOf = (values: number[]): number => (values.length ? values.sort((a, b) => a - b)[values.length >> 1]! : 0);

export function lightMoved(was: Pixels, now: Pixels): LightMoved {
  const { height, width } = was, long = Math.max(4, Math.min(CELLS, Math.floor(Math.sqrt(width * height / EACH) / 2))), side = Math.max(width, height) / long, wide = Math.ceil(width / side), high = Math.ceil(height / side);
  const by = new Uint32Array(511), before = new Float64Array(wide * high), after = new Float64Array(wide * high), count = new Uint32Array(wide * high);
  let all = 0;
  for (let p = 0; p < width * height; p += EACH) {
    const a = was.data[p * 4 + 1]!, b = now.data[p * 4 + 1]!, x = p % width, cell = Math.floor((p - x) / width / side) * wide + Math.floor(x / side);
    before[cell]! += a; after[cell]! += b; count[cell]! += 1;
    if (a >= NIGHT || b >= NIGHT) { by[b - a + 255]! += 1; all += 1; }
  }
  if (!all) return { by: 0, isInPart: false, against: 0, isGround: true };
  let middle = 0;
  for (let seen = by[0]!; seen * 2 < all; seen += by[middle]!) middle += 1;
  const shift = middle - 255, cells = Array.from(before, (sum, n) => ({ was: sum / count[n]!, moved: (after[n]! - sum) / count[n]! })), typical = Math.max(1, middleOf(cells.map((one) => one.was).filter((one) => one >= NIGHT)));
  const inOnePiece = (is: (cell: { readonly was: number; readonly moved: number }) => boolean): Uint8Array => {
    const { components, labels } = labelComponents(Uint8Array.from(cells, (cell) => Number(is(cell))), wide, high, 4), large = new Set(components.filter(({ pixels }) => pixels >= Math.max(4, cells.length * LEAST_THING)).map(({ id }) => id));
    return Uint8Array.from(labels, (id) => Number(large.has(id)));
  };
  const kept = inOnePiece((cell) => {
    // What the same change of light does here: little in the dark, and nothing beyond white.
    const expected = shift < 0 ? -shift * Math.min(1.2, cell.was / typical) : Math.min(shift, 255 - cell.was);
    return expected >= SHOWS && Math.abs(cell.moved) <= Math.min(STEPS, expected * KEPT);
  });
  const other = inOnePiece(({ moved }) => (shift < 0 ? moved >= MOVED : moved <= -MOVED));
  let rim = 0, still = 0;
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) if (x === 0 || y === 0 || x === wide - 1 || y === high - 1) { rim += 1; still += kept[y * wide + x]! | other[y * wide + x]!; }
  return { by: shift, isInPart: kept.includes(1), against: Math.round(middleOf(cells.filter((_, n) => other[n]).map(({ moved }) => moved))), isGround: still * 2 < rim };
}
