/** Small parts of the lines (photoChain.ts): places as a program names them, and laying one picture into another. */
import { Mask, maskOf } from './maskOf';
import { isOutline, numbers } from './places';
import type { Box, Picture } from './pictures';
import type { Unsure } from './unsure';

export type Outline = readonly (readonly number[])[];
export interface Circle { readonly cx: number; readonly cy: number; readonly r: number }
export type Place = readonly number[] | Outline | Circle;
export type Thing = Picture & Unsure & { readonly cutOff?: readonly string[]; readonly foot?: number };
export type Many<T> = T | readonly T[];

const isCircle = (value: unknown): value is Circle => typeof value === 'object' && value !== null && 'cx' in value && 'cy' in value && 'r' in value;
export const isPlace = (value: unknown): value is Place => numbers(value, 4) || isOutline(value) || isCircle(value);
/** What `seen` made of a place, and the place that it was made of. */
const READ = new WeakMap<object, unknown>();
/** `seen` for lines, too: what it gives is known again there as the place that was read, or the pixels of the photo would be reckoned a second time. */
export const seenForLines = (seen: (photo: unknown, place: unknown) => unknown) => (photo: unknown, place: unknown): unknown => {
  const note = (made: unknown): void => { if (typeof made !== 'object' || made === null) return; READ.set(made, place); if (Array.isArray(made) && Array.isArray(place)) made.forEach((one: unknown, n) => { if (typeof one === 'object' && one !== null) READ.set(one, place[n]); }); };
  const made = seen(photo, place);
  note(made);
  if (made instanceof Promise) made.then(note, () => undefined);
  return made;
};
/** A place as it was read off the small picture, whoever has reckoned with it since. */
export function asRead(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (READ.has(value)) return READ.get(value);
  if (Array.isArray(value)) return value.some((one) => asRead(one) !== one) ? value.map(asRead) : value;
  return Object.getPrototypeOf(value) === Object.prototype && 'keep' in value && asRead(value.keep) !== value.keep ? { ...value, keep: asRead(value.keep) } : value;
}
/** Points of a circle: enough that no corner shows. */
const ROUND = 48;
export const flatOutline = (place: Place): readonly number[] | Outline => (isCircle(place) ? Array.from({ length: ROUND }, (_, n) => [place.cx + place.r * Math.cos(n / ROUND * 2 * Math.PI), place.cy + place.r * Math.sin(n / ROUND * 2 * Math.PI)]) : place);
export const newName = (name: string, isClear: boolean): string => { const [, stem = name, ending = '.jpg'] = /^(.*?)(\.[^./]+)?$/u.exec(name) ?? []; return `${stem}-new${isClear ? '.png' : /^\.(?:png|jpe?g|webp|tiff?)$/iu.test(ending) ? ending : '.jpg'}`; };
export const hasClear = ({ data }: Picture): boolean => { for (let at = 3; at < data.length; at += 4) if (data[at]! < 255) return true; return false; };
/** 'the jar' of 'the jar with its lid': the rest says where to cut, and need not have changed. */
export const shortly = (what: string): string => what.replace(/\s*(?:,|\bwith\b|\bincluding\b|\band (?:its|their)\b).*$/u, '') || what;
export const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
/** How much of each pixel, 0 to 1, by a rule of one's own: `x` and `y` go from 0 at the left and top to 1. */
export type Share = (x: number, y: number) => number | boolean;
export function sharedOut(photo: Picture, share: Share): Mask {
  const { height, width } = photo, cover = new Uint8Array(width * height);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    const much = Number(share((x + 0.5) / width, (y + 0.5) / height));
    if (!Number.isFinite(much)) throw new Error(`only((x, y) => share): it gave ${String(much)} at ${((x + 0.5) / width).toFixed(2)}, ${((y + 0.5) / height).toFixed(2)}. x and y go from 0 to 1, and so does what it gives back.`);
    cover[p] = Math.round(Math.min(1, Math.max(0, much)) * 255);
  }
  return maskOf(photo, { width, height, data: cover });
}

/** The largest place of the photo's own shape in the middle of the turned one that holds no empty corner. */
export function filledPart({ data, height, width }: Picture, was: Picture): { left: number; top: number; right: number; bottom: number } {
  const place = (share: number): { left: number; top: number; right: number; bottom: number } => { const w = Math.floor(was.width * share), h = Math.floor(was.height * share), left = Math.floor((width - w) / 2), top = Math.floor((height - h) / 2); return { left, top, right: left + w, bottom: top + h }; };
  const isFull = ({ bottom, left, right, top }: ReturnType<typeof place>): boolean => left >= 0 && top >= 0 && [[left, top], [right - 1, top], [right - 1, bottom - 1], [left, bottom - 1]].every(([x, y]) => data[(y! * width + x!) * 4 + 3] === 255);
  let share = 1;
  while (share > 0.3 && !isFull(place(share))) share -= 0.002;
  return place(share);
}
/** Mirrored: 'across', left and right change places; 'down', top and bottom. */
export function mirrored({ data, height, width }: Picture, way: 'across' | 'down'): Picture {
  const out = new Uint8ClampedArray(data.length), row = width * 4;
  if (way === 'down') for (let y = 0; y < height; y += 1) out.set(data.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  else {
    // Bytes that came with a message may start anywhere; four at a time they are read only from every fourth place.
    const bytes = data.byteOffset % 4 ? data.slice() : data, from = new Uint32Array(bytes.buffer, bytes.byteOffset, width * height), to = new Uint32Array(out.buffer);
    for (let y = 0; y < height; y += 1) for (let x = 0, at = y * width; x < width; x += 1) to[at + width - 1 - x] = from[at + x]!;
  }
  return { width, height, left: 0, top: 0, data: out };
}
/** A part of the photo put back in its place. */
export function pastedIn(photo: Picture, part: Picture, { left, top }: { readonly left: number; readonly top: number }): Picture {
  const data = new Uint8ClampedArray(photo.data);
  for (let y = 0; y < part.height; y += 1) data.set(part.data.subarray(y * part.width * 4, (y + 1) * part.width * 4), ((y + top) * photo.width + left) * 4);
  return { ...photo, data };
}
/** `made` where the cover is, the photo elsewhere. */
/** The largest box that lies all inside of a mask: around it there is something else, too. */
export function innerBox({ box, data, width }: { readonly box: Box; readonly data: Uint8Array; readonly width: number }): readonly number[] {
  const wide = box.right - box.left, high = box.bottom - box.top, isIn = (left: number, top: number, w: number, h: number): boolean => {
    let all = 0, many = 0;
    for (let v = 0; v < 24; v += 1) for (let u = 0; u < 24; u += 1) { all += 1; many += Number(data[Math.floor(top + (v + 0.5) / 24 * h) * width + Math.floor(left + (u + 0.5) / 24 * w)]! > 200); }
    return many >= all * 0.98;
  };
  for (let share = 1; share > 0.04; share *= 0.8) for (let y = 0; y <= 8; y += 1) for (let x = 0; x <= 8; x += 1) {
    // From the middle outward.
    const at = (n: number): number => 0.5 + (n % 2 ? 1 : -1) * Math.ceil(n / 2) / 8, w = Math.max(1, wide * share), h = Math.max(1, high * share), left = box.left + (wide - w) * at(x), top = box.top + (high - h) * at(y);
    if (isIn(left, top, w, h)) return [Math.floor(left), Math.floor(top), Math.ceil(left + w), Math.ceil(top + h)];
  }
  throw new Error('light({white: …}): that is too thin to read its color. Take a place on paper, a label or a wall: [left, top, right, bottom].');
}
export function laidOver(photo: Picture, made: Picture, cover: Uint8Array): Picture {
  if (made.width !== photo.width || made.height !== photo.height) throw new Error('only: this step makes another size, so it cannot be for one place alone.');
  const data = new Uint8ClampedArray(photo.data);
  for (let p = 0; p < cover.length; p += 1) if (cover[p]) for (let c = 0; c < 4; c += 1) data[p * 4 + c] = photo.data[p * 4 + c]! + (made.data[p * 4 + c]! - photo.data[p * 4 + c]!) * cover[p]! / 255;
  return { ...photo, data };
}
