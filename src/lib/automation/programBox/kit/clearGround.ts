/** A picture with clear ground: under what is clear lies a color that nobody sees, mostly black. Here it is kept from being read as ground, and what goes there leaves clear ground behind. */
import { encodeLinear, SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';
import { cellsOf, type Stay } from './clearKept';
import { nearestSet } from './maskPixels';
import type { Box, Picture } from './pictures';
import { patches } from './things';

/** Below this, of 255, nothing is to be seen. */
export const CLEAR = 8;
/** From this share of clear pixels on a file is a logo or a cut out thing, and no photo. */
const OF_LOGO = 0.05;
export const isLogo = ({ data }: Picture): boolean => { let clear = 0; for (let at = 3; at < data.length; at += 4) clear += Number(data[at]! < 20); return clear * 4 >= data.length * OF_LOGO; };
export function hasClear({ data }: Picture): boolean { for (let at = 3; at < data.length; at += 4) if (data[at]! < 255) return true; return false; }

const GROUNDS = [[255, 255, 255], [0, 0, 0], [128, 128, 128], [0, 190, 0], [220, 0, 220]] as const;
/** The picture on the plain ground that is least like anything in it, for whatever tells a thing from its ground by color; the picture itself where nothing is clear. */
export function onPlain(photo: Picture): { readonly picture: Picture; readonly ground: readonly number[] | null } {
  if (!hasClear(photo)) return { picture: photo, ground: null };
  const { data, width } = photo, some: number[] = [], every = Math.max(1, Math.floor(data.length / 4 / 20_000)) * 4;
  // Not a divisor of the width, or only a few columns are looked at.
  for (let at = 0, step = (every / 4) % width === 0 ? every + 4 : every; at < data.length; at += step) if (data[at + 3]! > 127) some.push(at);
  const nearest = (ground: readonly number[]): number => { const offs = some.map((at) => Math.hypot(...ground.map((one, c) => data[at + c]! - one))).sort((a, b) => a - b); return offs[Math.floor(offs.length * 0.02)] ?? 0; };
  const offs = GROUNDS.map(nearest), ground = GROUNDS[offs.indexOf(Math.max(...offs))]!, out = new Uint8ClampedArray(data.length);
  for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]! / 255; for (let c = 0; c < 3; c += 1) out[at + c] = data[at + c]! * a + ground[c]! * (1 - a); out[at + 3] = 255; }
  return { picture: { ...photo, data: out }, ground };
}
/** What was changed on the plain ground, back on the clear one: ink of one color, as much of it in each pixel as lies on the ground there. On a label that is not clear it is taken as it came. */
export function offPlain(photo: Picture, before: Picture, made: Picture, ground: readonly number[]): Picture {
  const { height, width } = photo, out = { ...made, data: photo.data.slice() }, all: number[] = [], bare = ground.map((one) => LINEAR[one]!);
  let left = width, top = height, right = 0, bottom = 0;
  for (let at = 0; at < out.data.length; at += 4) {
    if (made.data[at] === before.data[at] && made.data[at + 1] === before.data[at + 1] && made.data[at + 2] === before.data[at + 2]) continue;
    const x = (at >> 2) % width, y = ((at >> 2) - x) / width;
    all.push(at); left = Math.min(left, x - 2); top = Math.min(top, y - 2); right = Math.max(right, x + 2); bottom = Math.max(bottom, y + 2);
  }
  // The rim around all of it tells what it stands on: what stood there before was not clear in either case.
  let clear = 0, rim = 0;
  for (let y = Math.max(0, top); y <= Math.min(height - 1, bottom); y += 1) for (let x = Math.max(0, left); x <= Math.min(width - 1, right); x += y === top || y === bottom ? 1 : Math.max(1, right - left)) { rim += 1; if (photo.data[(y * width + x) * 4 + 3]! < CLEAR) clear += 1; }
  const isOnClear = clear * 2 > rim, changed = all.filter((at) => isOnClear || photo.data[at + 3]! < 255);
  if (!isOnClear) for (const at of all) if (photo.data[at + 3] === 255) out.data.set(made.data.subarray(at, at + 3), at);
  const offs = changed.map((at) => Math.hypot(...bare.map((one, c) => LINEAR[made.data[at + c]!]! - one))), most = offs.slice().sort((a, b) => a - b)[Math.floor(offs.length * 0.95)] ?? 0;
  const full = changed.filter((_, n) => offs[n]! >= most * 0.98), ink = bare.map((one, c) => full.reduce((sum, at) => sum + LINEAR[made.data[at + c]!]!, 0) / Math.max(1, full.length) - one), long = ink.reduce((sum, one) => sum + one * one, 0);
  for (const at of changed) {
    const share = long < 1e-4 ? 0 : Math.min(1, Math.max(0, bare.reduce((sum, one, c) => sum + (LINEAR[made.data[at + c]!]! - one) * ink[c]!, 0) / long));
    if (share * 255 < CLEAR) { out.data.fill(0, at, at + 4); continue; }
    for (let c = 0; c < 3; c += 1) out.data[at + c] = encodeLinear(Math.min(1, Math.max(0, bare[c]! + (LINEAR[made.data[at + c]!]! - bare[c]!) / share)));
    out.data[at + 3] = share * 255;
  }
  return out;
}
/** The picture with the nearest color that is to be seen under what is clear, for whatever reads the light of a thing up to its edge. It looks the same. */
export function edgeCarried(photo: Picture): Picture {
  if (!hasClear(photo)) return photo;
  const { height, width } = photo, data = photo.data.slice(), isSeen = Uint8Array.from({ length: width * height }, (_, p) => Number(data[p * 4 + 3]! > 127));
  if (!isSeen.includes(1)) return photo;
  const { dx, dy } = nearestSet(isSeen, { width, height });
  for (let p = 0; p < isSeen.length; p += 1) if (data[p * 4 + 3]! < CLEAR) { const from = (p + dy[p]! * width + dx[p]!) * 4; data[p * 4] = data[from]!; data[p * 4 + 1] = data[from + 1]!; data[p * 4 + 2] = data[from + 2]!; }
  return { ...photo, data };
}
/** What is clear, as a thing that has to stay: no ground to go by, and never painted. */
export function clearPart(photo: Picture): Picture {
  const data = new Uint8ClampedArray(photo.data.length);
  for (let at = 3; at < data.length; at += 4) data[at] = photo.data[at]! < 255 ? 255 : 0;
  return { ...photo, data };
}
/** A cover, 0 to 255 for each pixel, of only what is to be seen. */
export function ofSeen(cover: Uint8Array, photo: Picture): Uint8Array { return hasClear(photo) ? cover.map((one, p) => Math.round(one * photo.data[p * 4 + 3]! / 255)) : cover; }

/** A line drawn by eye, or a cut, may miss so much of the thing and still means it; a box holds nearly all of it. */
const MEANT = 0.7, BOXED = 0.9;
/** Of another thing that reaches into a box so much, to what goes, and it is not clear which of them is meant. */
const OTHERS = 0.25;
/** So far, in shares of the photo's long side, a mark may lie beside the thing. */
const SLACK = 0.018;
export type Mark = readonly number[] | Picture;
/** What stands by itself on clear ground goes, and nothing is painted there. `left`: the marks that mean something else, like a spot on a thing. */
export function offClear(photo: Picture, marks: readonly Mark[], stays: readonly Stay[]): { readonly picture: Picture; readonly left: Mark[] } {
  if (!hasClear(photo)) return { picture: photo, left: [...marks] };
  const { height, width } = photo, picture = { ...photo, data: photo.data.slice() }, slack = Math.ceil(Math.max(width, height) * SLACK);
  const left = marks.filter((mark) => !goesFrom(picture, mark, stays, slack));
  return { picture: left.length < marks.length ? picture : photo, left };
}
function goesFrom(picture: Picture, mark: Mark, stays: readonly Stay[], slack: number): boolean {
  const { data, height, width } = picture, isBox = !('data' in mark) && mark.length === 4;
  const [l, t, r, b] = 'data' in mark ? [mark.left - picture.left, mark.top - picture.top, mark.left - picture.left + mark.width, mark.top - picture.top + mark.height] : isBox ? mark : [0, 1].flatMap((n) => [Math.min(...mark.filter((_, at) => at % 2 === n))]).concat([0, 1].flatMap((n) => [Math.max(...mark.filter((_, at) => at % 2 === n))]));
  const area: Box = { left: Math.max(0, Math.round(l!) - slack), top: Math.max(0, Math.round(t!) - slack), right: Math.min(width, Math.round(r!) + slack), bottom: Math.min(height, Math.round(b!) + slack) }, w = area.right - area.left, h = area.bottom - area.top;
  if (w < 1 || h < 1) return false;
  const at = (p: number): number => ((Math.floor(p / w) + area.top) * width + p % w + area.left) * 4, isIn = cellsOf([isBox ? [l!, t!, r!, t!, r!, b!, l!, b!] : mark], picture, area, 1), held = cellsOf(stays, picture, area, 1);
  const { map, sizes } = patches(Uint8Array.from({ length: w * h }, (_, p) => Number(data[at(p) + 3]! >= CLEAR)), w, h, true), inside = sizes.map(() => 0), isTied = sizes.map(() => false);
  for (let p = 0; p < map.length; p += 1) if (map[p]) {
    const x = p % w, y = (p - x) / w;
    if (isIn[p]) inside[map[p]!]! += 1;
    if (held[p] || (x === 0 && area.left > 0) || (y === 0 && area.top > 0) || (x === w - 1 && area.right < width) || (y === h - 1 && area.bottom < height)) isTied[map[p]!] = true;
  }
  const isGoing = sizes.map((size, label) => label > 0 && !isTied[label] && inside[label]! >= size * (isBox ? BOXED : MEANT)), sum = (is: boolean): number => inside.reduce((all, one, label) => all + (label > 0 && isGoing[label] === is ? one : 0), 0);
  if (!sum(true) || sum(false) > sum(true) * OTHERS) return false;
  for (let p = 0; p < map.length; p += 1) if (map[p] ? isGoing[map[p]!] : isIn[p] && !held[p]) data.fill(0, at(p), at(p) + 4);
  return true;
}
