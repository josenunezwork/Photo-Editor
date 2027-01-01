/** Setting things that were cut out: on a line, as large as they are to be, with the shadow of a thing that stands or hangs. */
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/programBox/programBox';

import { lowest } from './castShadow';
import { enlargeWithDetail } from './enlarge';
import { checkedPicture, cut, inkBox, inRange, resize, type Box, type Picture } from './pictures';
import { markStood } from './standing';

export { shadow, type Shadow } from './castShadow';

/** What a cut-out knows of itself goes with it when it is set. */
export interface Named extends Picture { readonly name?: string; readonly cutOff?: readonly string[] }
export interface ArrangeOptions {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly columns?: number;
  readonly gap?: number;
  readonly heights?: readonly number[];
  readonly same?: boolean;
}

/** Past the first a thing gets soft the plain way, and past the second also the way that keeps its edges. */
export const PLAIN_ENLARGED = 1.3, MOST_ENLARGED = 1.6;
/** Where a size was asked for in so many words it is made so many times as large at most, and that is told: seen as a whole it is still clean, close up a little soft. */
const ASKED_ENLARGED = 3;
/** No picture that a program makes may have more pixels; told before one is made, for making it is what takes the memory. */
const MOST_PIXELS = PROGRAM_BOX_LIMITS.pixels;
/** Past MOST_ENLARGED a result of more pixels is made the plain way: the other one takes a third of a second and some forty megabytes for each million. */
const MOST_WITH_DETAIL = 16_000_000;
/** Just under what the plain way allows: things in a row are all enlarged by one way. */
const ARRANGE_MOST_ENLARGED = 1.29;

/** From this cover on one sees it: what is fainter round a cut is haze, and glass is not. */
const SEEN = 32;
/** What one sees of it, in its own pixels; all of it when nothing is that solid. */
export function seenBox({ data, height, width }: Picture): Box {
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, at = 3; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) if (data[at]! >= SEEN) {
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = y + 1;
  }
  return right ? { left, top, right, bottom } : { left: 0, top: 0, right: width, bottom: height };
}

export interface Place { readonly centerX?: number; readonly foot?: number; readonly width?: number; readonly height?: number }
const tallestBy = (thing: Named, by: number): number => { const { bottom, top } = seenBox(cut(checkedPicture(thing), inkBox(thing))); return Math.max(1, Math.floor((bottom - top) * by)); };
/** How tall it may stand and be sharp still. */
export const tallest = (thing: Named): number => tallestBy(thing, MOST_ENLARGED);
/** How tall `stand` sets it at most. */
export const tallestAsked = (thing: Named): number => tallestBy(thing, ASKED_ENLARGED);

/** How many times as large it may become at most, by its size alone. */
export const timesThatFit = ({ height, width }: Pick<Picture, 'height' | 'width'>): number => Math.max(1, Math.sqrt(MOST_PIXELS / (width * height)) * 0.999);

/** As tall (or as wide) as you say, its lowest point on y = foot. What is not said stays as it is. `tell` hears how much it was enlarged where one may see it. */
export function stand(thing: Named, how: Place = {}, tell: (words: string) => void = () => undefined): Named {
  const place = '`stand(thing, {centerX, foot, height})`: ', all = cut(checkedPicture(thing), inkBox(thing)), seen = seenBox(all), wide = seen.right - seen.left, called = `“${thing.name ?? 'It'}”`, { centerX = all.left + (seen.left + seen.right) / 2, foot = all.top + lowest(all), height, width } = how;
  inRange(centerX, -30_000, 30_000, `${place}centerX`); inRange(foot, -30_000, 30_000, `${place}foot`);
  if (height !== undefined) inRange(height, 1, 30_000, `${place}height`); else if (width !== undefined) inRange(width, 1, 30_000, `${place}width`);
  const asked = height !== undefined ? height / (seen.bottom - seen.top) : width !== undefined ? width / wide : 1, fits = timesThatFit(all), by = Math.min(ASKED_ENLARGED, fits, asked);
  // A height out of tallestAsked is a pixel's part below its bound.
  if (fits < Math.min(ASKED_ENLARGED, asked)) tell(`${called} is enlarged ${by.toFixed(1)} times and not ${asked.toFixed(1)}: larger it would have more than ${Math.round(MOST_PIXELS / 1e6).toString()} million pixels. It is ${Math.floor((seen.bottom - seen.top) * by).toString()} high now, so what stands beside it has to go with that.`);
  else if (asked > ASKED_ENLARGED + 0.01) tell(`${called} is enlarged ${ASKED_ENLARGED.toString()} times and not ${asked.toFixed(1)}, for the photo has no more pixels of it: close up it is a little soft, and larger it would be a blur. It is ${Math.floor((seen.bottom - seen.top) * by).toString()} high now, so what stands beside it has to go with that.`);
  else if (by > MOST_ENLARGED + 1e-9) tell(`${called} is enlarged ${by.toFixed(1)} times, for the photo has no more pixels of it: close up it is a little soft. Up to height: ${Math.floor((seen.bottom - seen.top) * MOST_ENLARGED).toString()} it stays quite sharp.`);
  const size = { width: Math.max(1, Math.round(all.width * by)), height: Math.max(1, Math.round(all.height * by)) }, now = by === 1 ? all : by > PLAIN_ENLARGED && (by <= MOST_ENLARGED + 1e-9 || size.width * size.height <= MOST_WITH_DETAIL) ? enlargeWithDetail(all, size) : resize(all, { ...size, fit: 'stretch' });
  return markStood({ ...now, left: Math.round(centerX - (seen.left + wide / 2) * now.width / all.width), top: Math.round(foot - lowest(now)), ...(thing.name === undefined ? {} : { name: thing.name }), ...(thing.cutOff === undefined ? {} : { cutOff: thing.cutOff }) });
}

/** Sets cut-out things side by side or in rows inside a box, aligned by their feet and never enlarged past 1.3×. */
export function arrange(list: readonly Named[], how: ArrangeOptions): Named[] {
  const place = '`arrange(things, { left, top, right, bottom })`: ';
  if (!Array.isArray(list) || !list.length) throw new Error('arrange(things, { left, top, right, bottom }) needs a list with at least one picture.');
  const left = inRange(how?.left, -30_000, 30_000, `${place}left`);
  const top = inRange(how?.top, -30_000, 30_000, `${place}top`);
  const right = inRange(how?.right, -30_000, 30_000, `${place}right`);
  const bottom = inRange(how?.bottom, -30_000, 30_000, `${place}bottom`);
  if (!(right > left) || !(bottom > top)) throw new Error('arrange(things, { left, top, right, bottom }) needs right larger than left and bottom larger than top: the place all of them have together.');
  const columns = how.columns ?? list.length;
  inRange(columns, 1, 1000, `${place}columns`, 'It is how many stand in one row.');
  if (!Number.isInteger(columns)) throw new Error(`${place}columns must be a whole number, not ${columns.toString()}.`);
  if (how.gap !== undefined) inRange(how.gap, 0, 30_000, `${place}gap`, 'It is the space between them in pixels.');
  if (how.heights !== undefined) {
    if (!Array.isArray(how.heights) || how.heights.length !== list.length) {
      throw new Error(`${place}heights must give one positive number for each of the ${list.length.toString()} things.`);
    }
    for (const h of how.heights) inRange(h, 1e-6, 1e9, `${place}heights`, 'Each number is how tall that thing really is.');
  }
  const all = list.map((one) => cut(checkedPicture(one))), sizes = all.map((one) => { const { bottom, left: from, right: to, top: head } = seenBox(one); return { width: to - from, height: bottom - head }; });
  const tall = sizes.map((one, n) => (how.heights ? how.heights[n]! : how.same ? 1000 : one.height));
  const wide = sizes.map((one, n) => tall[n]! * one.width / one.height);
  const rows: number[][] = [];
  for (let n = 0; n < all.length; n += columns) rows.push(all.slice(n, n + columns).map((_, k) => n + k));
  const air = how.gap ?? Math.round((right - left) * (rows.length > 1 ? 0.04 : 0.03));
  const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);
  const high = rows.map((row) => Math.max(...row.map((n) => tall[n]!)));
  const column = rows[0]!.map((_, k) => Math.max(...rows.flatMap((row) => (row[k] === undefined ? [] : [wide[row[k]!]!]))));
  const by = Math.min(
    (right - left - air * (column.length - 1)) / sum(column),
    (bottom - top - air * (rows.length - 1)) / sum(high),
    ...sizes.map((one, n) => ARRANGE_MOST_ENLARGED * one.height / tall[n]!),
  );
  if (!(by > 0)) throw new Error('There is no room for so many with that gap. Make the box wider or the gap smaller.');
  // What is left of the width goes between them, up to a point: the same everywhere.
  const between = column.length > 1 ? Math.min(how.gap ?? air * 2.5, (right - left - sum(column) * by) / (column.length - 1)) : 0;
  const down = rows.length > 1 ? Math.min(Math.max(air, between), (bottom - top - sum(high) * by) / (rows.length - 1)) : 0;
  const start = (left + right - sum(column) * by - between * (column.length - 1)) / 2;
  let foot = (top + bottom - sum(high) * by - down * (rows.length - 1)) / 2;
  const out: Named[] = [];
  rows.forEach((row, r) => {
    let x = start;
    foot += high[r]! * by;
    row.forEach((n, k) => {
      const source = list[n]!;
      const named: Named = {
        ...all[n]!,
        ...(source.name === undefined ? {} : { name: source.name }),
        ...(source.cutOff === undefined ? {} : { cutOff: source.cutOff }),
      };
      out.push(stand(named, { height: tall[n]! * by, centerX: x + column[k]! * by / 2, foot }));
      x += column[k]! * by + between;
    });
    foot += down;
  });
  return out;
}
