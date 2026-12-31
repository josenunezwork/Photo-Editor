/** Where on a photo lettering has room: on calm ground, off everything that has to stay free, in line with an edge or the middle of something. */
import type { Box, Picture } from '@/lib/automation/programBox/kit/pictures';
import { wider } from './paint';
import type { Block } from './type';

/** How restless and how bright each part of a photo is, summed up so that any box is answered at once. */
export class Calm {
  readonly cell: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly sums: readonly Float64Array[];
  constructor({ data, height, width }: Picture) {
    this.cell = Math.max(1, Math.max(width, height) / 160);
    this.cols = Math.max(1, Math.floor(width / this.cell)); this.rows = Math.max(1, Math.floor(height / this.cell));
    const { cell, cols, rows } = this, light = new Float64Array(cols * rows), rough = new Float64Array(cols * rows), step = Math.max(1, cell / 5);
    for (let row = 0; row < rows; row += 1) for (let col = 0; col < cols; col += 1) {
      let sum = 0, squares = 0, count = 0;
      for (let y = row * cell; y < (row + 1) * cell - 0.01; y += step) for (let x = col * cell; x < (col + 1) * cell - 0.01; x += step) {
        const at = (Math.min(height - 1, Math.floor(y)) * width + Math.min(width - 1, Math.floor(x))) * 4, one = (data[at]! * 0.299 + data[at + 1]! * 0.587 + data[at + 2]! * 0.114) / 255;
        sum += one; squares += one * one; count += 1;
      }
      light[row * cols + col] = sum / count; rough[row * cols + col] = Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2));
    }
    for (let row = rows - 1; row >= 0; row -= 1) for (let col = cols - 1; col >= 0; col -= 1) { const at = row * cols + col; rough[at] = rough[at]! + (col ? Math.abs(light[at]! - light[at - 1]!) : 0) + (row ? Math.abs(light[at]! - light[at - cols]!) : 0); }
    // Fur, carpet and wood are ground, too: only what is rougher than most of the photo is something to be seen.
    const usual = Math.max(0.025, [...rough].sort((one, other) => one - other)[Math.floor(rough.length * 0.55)]! * 1.5);
    this.sums = [rough, light, light.map((one) => one * one), rough.map((one) => Math.max(0, one - usual))].map((from) => {
      const out = new Float64Array((cols + 1) * (rows + 1));
      for (let row = 0; row < rows; row += 1) { let line = 0; for (let col = 0; col < cols; col += 1) { line += from[row * cols + col]!; out[(row + 1) * (cols + 1) + col + 1] = out[row * (cols + 1) + col + 1]! + line; } }
      return out;
    });
  }
  /** `rough`: 0.01 is a wall, 0.05 a carpet, over 0.1 leaves; `uneven`: how far its light goes apart. `busy`: how much is to be seen there, gentle light not counted. */
  at(box: Box): { readonly rough: number; readonly uneven: number; /** `busy` for each part of the box. */ readonly over: number; readonly busy: number } {
    const { cell, cols, rows } = this, held = (value: number, most: number): number => Math.min(most, Math.max(0, Math.round(value / cell)));
    const left = Math.min(held(box.left, cols), cols - 1), right = Math.max(left + 1, held(box.right, cols)), top = Math.min(held(box.top, rows), rows - 1), bottom = Math.max(top + 1, held(box.bottom, rows)), count = (right - left) * (bottom - top);
    const [rough, light, squares, busy] = this.sums.map((sum) => sum[bottom * (cols + 1) + right]! - sum[top * (cols + 1) + right]! - sum[bottom * (cols + 1) + left]! + sum[top * (cols + 1) + left]!) as [number, number, number, number];
    return { busy, over: busy / count, rough: rough / count, uneven: Math.sqrt(Math.max(0, squares / count - (light / count) ** 2)) };
  }
}

export const meet = (one: Box, other: Box): boolean => one.left < other.right && other.left < one.right && one.top < other.bottom && other.top < one.bottom;
export const around = (all: readonly Box[]): Box => ({ left: Math.min(...all.map(({ left }) => left)), top: Math.min(...all.map(({ top }) => top)), right: Math.max(...all.map(({ right }) => right)), bottom: Math.max(...all.map(({ bottom }) => bottom)) });

/** A face laid flat (flat.ts): it ends where the thing ends, not where a photo does, and what is written on it stands in its middle. */
export type Face = Picture & { readonly isFace?: true };

export interface Wanted {
  readonly blocks: readonly Block[];
  /** Largest and smallest height of the main letters, in pixels. */
  readonly most: number; readonly least: number;
  /** A word for the place: 'top left', 'bottom', 'right', 'middle'. */
  readonly at?: string | undefined;
  /** What a block needs around its letters, in heights of its letters: for a badge or a tag. */
  readonly pad?: readonly [number, number];
  readonly isCorner?: boolean;
  /** Widest a block may be, as a share of the photo. */
  readonly wide?: number;
  /** How much its size counts. */
  readonly large?: number;
  /** What each line after the first costs. */
  readonly perLine?: number;
  /** How much a restless ground matters. */
  readonly calm?: number;
  /** Smallest heights of any letters, in pixels, the best first: the first that has room is held. */
  readonly fine?: readonly number[];
  /** Against a place of the photo instead of `at`. */
  readonly near?: Near;
}
/** Centered to a box: right below or above it, at the side with more calm room, or on it. */
export interface Near { readonly side: 'under' | 'above' | 'beside' | 'on'; readonly box: Box }
/** How much is free on each side of a box, up to what has to stay free or the edge of the photo, in pixels. */
export type Rooms = Readonly<Record<'under' | 'above' | 'left' | 'right', number>>;
/** Said by whoever knows how the writer counts pixels (lineBeside.ts). */
export class NoRoom extends Error {
  constructor(readonly side: Near['side'], /** The least height, or beside it the least width, that is needed. */ readonly needs: number, readonly rooms: Rooms) { super(`There is no room ${side} it: ${Math.ceil(needs).toString()} pixels are needed.`); }
}
export interface Found extends Box { readonly block: Block; readonly unit: number; /** Just in the middle, as it was asked for; or not, since something that stays free lies there. */ readonly isMiddle?: true; readonly isBeside?: true }

export const marginOf = ({ height, width }: { readonly width: number; readonly height: number }): number => Math.round(Math.min(width, height) * 0.06);
const PLACE = /^(?:(top|bottom|middle)(?: (left|right))?|left|right)$/u;

export function roomsBy({ height, width }: { readonly width: number; readonly height: number }, { bottom, left, right, top }: Box, keep: readonly Box[], edge: number): Rooms {
  const others = keep.filter((one) => !meet(one, { left, top, right, bottom })), across = others.filter((one) => one.left < right && one.right > left), along = others.filter((one) => one.top < bottom && one.bottom > top), free = (value: number): number => Math.max(0, value);
  return {
    under: free(Math.min(height - edge, ...across.filter((one) => one.top >= bottom).map((one) => one.top)) - bottom), above: free(top - Math.max(edge, ...across.filter((one) => one.bottom <= top).map((one) => one.bottom))),
    left: free(left - Math.max(edge, ...along.filter((one) => one.right <= left).map((one) => one.right))), right: free(Math.min(width - edge, ...along.filter((one) => one.left >= right).map((one) => one.left)) - right),
  };
}
const smallestOf = ({ pieces }: Block): number => Math.min(...pieces.map(({ size }) => size));
/** Throws `NoRoom` where even the smallest letters have none; null where only letters of that least height, `fine`, have none. */
function placeNear(photo: Picture, calm: Calm, keep: readonly Box[], { blocks, calm: matters = 1, large = 0.9, least, most, pad: [padX, padY] = [0, 0], perLine = 0 }: Wanted, { box: by, side }: Near, fine: number): Found | null {
  const { height, width } = photo, edge = marginOf(photo) * 0.5, middleX = (by.left + by.right) / 2, middleY = (by.top + by.bottom) / 2, isIn = (value: number, long: number, all: number): number => Math.min(all - edge - long, Math.max(edge, value)), smallest = Math.min(...blocks.map(smallestOf));
  let best: Found | null = null, top = -Infinity, needs = Infinity;
  for (const block of blocks) for (let part = 1; most * part >= least - 0.01; part -= 0.06) {
    const unit = most * part, w = (block.width + padX * 2) * unit, h = (block.height + padY * 2) * unit, gap = Math.max(edge * 0.6, unit * 0.35), step = Math.max(2, h / 4);
    needs = Math.min(needs, side === 'beside' ? w + gap : side === 'on' ? h : h + gap);
    if (w > width - edge * 2 || h > height - edge * 2 || smallestOf(block) * unit < fine) continue;
    const spots: (readonly [x: number, y: number, off: number])[] = [], x = isIn(middleX - w / 2, w, width), y = isIn(middleY - h / 2, h, height);
    if (side === 'on') { if (w <= (by.right - by.left) * 0.94 && h <= (by.bottom - by.top) * 0.94) spots.push([middleX - w / 2, middleY - h / 2, 0]); }
    else if (side === 'beside') { for (let at = by.right + gap; at + w <= width - edge; at += step) spots.push([at, y, at - by.right]); for (let at = by.left - gap - w; at >= edge; at -= step) spots.push([at, y, by.left - at - w]); }
    else if (side === 'under') for (let at = by.bottom + gap; at + h <= height - edge; at += step) spots.push([x, at, at - by.bottom]);
    else for (let at = by.top - gap - h; at >= edge; at -= step) spots.push([x, at, by.top - at - h]);
    for (const [left, at, off] of spots) {
      const box = { left, top: at, right: left + w, bottom: at + h };
      if (keep.some((one) => meet(wider(one, gap * 0.5), box))) continue;
      const here = calm.at(box), score = part * large - (smallestOf(block) - smallest) * 0.3 - perLine * (new Set(block.pieces.filter((one) => one.size === 1).map((one) => one.base)).size - 1) - matters * (5 * here.rough + 1.6 * here.uneven + 16 * here.over) - off / Math.min(width, height) * 3;
      if (score > top) { top = score; best = { ...box, block, unit }; }
    }
  }
  if (!best && !fine) throw new NoRoom(side, needs, roomsBy(photo, by, keep, edge));
  return best;
}
/** A named place holds: at the very top or bottom, and only when nothing fits there a little further in. */
export function findPlace(photo: Picture, calm: Calm, keep: readonly Box[], wanted: Wanted): Found | null {
  const named = (one: Wanted, fine: number): Found | null => {
    const strict = /top|bottom|^middle$/u.test(one.at ?? '') ? placeIn(photo, calm, keep, one, fine, true) : null, found = strict ?? placeIn(photo, calm, keep, one, fine, false);
    return found && one.at === 'middle' ? { ...found, ...(strict ? { isMiddle: true } : { isBeside: true }) } : found;
  };
  return [...wanted.fine ?? [], 0].reduce<Found | null>((found, fine) => found ?? (wanted.near ? placeNear(photo, calm, keep, wanted, wanted.near, fine) : named(wanted, fine)), null);
}
function placeIn(photo: Picture, calm: Calm, keep: readonly Box[], { at, blocks, calm: usual = 1, isCorner = false, large = 0.9, least, most, pad: [padX, padY] = [0, 0], perLine = 0, wide = 1 }: Wanted, fine: number, isStrict: boolean): Found | null {
  if (at !== undefined && !PLACE.test(at)) throw new Error(`at is 'top', 'bottom', 'left', 'right', 'middle', 'top left' and so on, not '${at}'. Leave it out and the calmest free place is taken.`);
  const { height, width } = photo, margin = marginOf(photo), free = margin * 0.45, thing = keep.length ? around(keep) : null, spots = [...Array(11).keys()].map((n) => n / 10);
  const middleY = thing ? (thing.top + thing.bottom) / 2 : height / 2;
  // Where the place is given to the point, only the size is to be chosen, and the calm of the ground says nothing about that.
  const isCenter = isStrict && at === 'middle', matters = isCenter ? 0 : usual, smallest = Math.min(...blocks.map(smallestOf));
  let best: Found | null = null, top = -Infinity;
  for (const block of blocks) for (let part = 1; most * part >= least - 0.01; part -= 0.08) {
    const unit = most * part, w = (block.width + padX * 2) * unit, h = (block.height + padY * 2) * unit, held = keep.map((box) => wider(box, isCorner ? free : Math.max(margin * 0.6, unit * 0.42))), right = width - margin - w, bottom = height - margin - h;
    if (right < margin || bottom < margin || w > width * wide || smallestOf(block) * unit < fine) continue;
    const inX = (x: number): boolean => x >= margin - 1 && x <= right + 1, inY = (y: number): boolean => y >= margin - 1 && y <= bottom + 1;
    const xs = isCenter ? [(width - w) / 2] : isStrict && /left|right/u.test(at!) ? [at!.includes('left') ? margin : right] : [margin, right, (width - w) / 2, ...(isCorner ? [] : [...keep.map((box) => (box.left + box.right - w) / 2), ...(thing ? [(thing.left - w) / 2, (thing.right + width - w) / 2, thing.left] : []), ...spots.map((n) => margin + (right - margin) * n)])].filter(inX);
    const ys = isCenter ? [(height - h) / 2] : isStrict ? [at!.includes('top') ? margin : bottom] : [margin, bottom, ...(isCorner && !at ? [] : [(height - h) / 2, middleY - h / 2, ...(thing ? [(thing.top - h) / 2, (thing.bottom + height - h) / 2] : []), ...spots.map((n) => margin + (bottom - margin) * n)])].filter(inY);
    for (const x of xs) for (const y of ys) {
      const box = { left: x, top: y, right: x + w, bottom: y + h }, cx = (x + w / 2) / width, cy = (y + h / 2) / height;
      if (at?.includes('top') && cy > 0.42 || at?.includes('bottom') && cy < 0.58 || at?.includes('left') && cx > 0.46 || at?.includes('right') && cx < 0.54 || at?.startsWith('middle') && Math.abs(cy - 0.5) > 0.12) continue;
      if (held.some((one) => meet(one, box))) continue;
      const here = calm.at(box), near = calm.at(wider(box, Math.max(free, unit * 0.3))), isMiddle = Math.abs(cx * width - width / 2) < 2, isOver = keep.some((box) => Math.abs(x + w / 2 - (box.left + box.right) / 2) < 2 && box.right - box.left > w * 0.4 && box.right > x && box.left < x + w), isLeft = Math.abs(x - margin) < 2, isRight = Math.abs(x - right) < 2, isBetween = thing !== null && (Math.abs(x - (thing.left - w) / 2) < 2 || Math.abs(x - (thing.right + width - w) / 2) < 2);
      const line = { left: isLeft ? 0.16 : isBetween ? 0.1 : thing && Math.abs(x - thing.left) < 2 ? 0.08 : -0.08, center: isOver ? 0.18 : isMiddle ? 0.16 : isBetween ? 0.12 : -0.12, right: isRight ? 0.1 : -0.1 }[block.align];
      const upright = Math.abs(cy * height - middleY) < 2 && !isMiddle && !isOver ? 0.08 : Math.abs(y - margin) < 2 || Math.abs(y - bottom) < 2 ? 0.05 : 0;
      const score = part * large - (smallestOf(block) - smallest) * 0.3 - perLine * (new Set(block.pieces.filter((one) => one.size === 1).map((one) => one.base)).size - 1) - matters * (5 * here.rough + 2.5 * near.rough + 1.6 * here.uneven + 16 * here.over) - (at?.includes('top') ? (y - margin) / height : at?.includes('bottom') ? (bottom - y) / height : 0) * 1.5 + (isCorner ? (isLeft || isRight ? 0.1 : 0) + (cy < 0.5 ? 0.04 : 0) : line + upright);
      if (score > top) { top = score; best = { ...box, block, unit }; }
    }
  }
  return best;
}
