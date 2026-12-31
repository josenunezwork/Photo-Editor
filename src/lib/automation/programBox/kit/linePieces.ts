/** Small parts of the lines (photoChain.ts): places as a program names them, and laying one picture into another. */
import { Mask, maskOf } from './maskOf';
import { isOutline, numbers } from './places';
import type { Picture } from './pictures';
import type { Unsure } from './unsure';

export type Outline = readonly (readonly number[])[];
export interface Circle { readonly cx: number; readonly cy: number; readonly r: number }
export type Place = readonly number[] | Outline | Circle;
export type Thing = Picture & Unsure & { readonly cutOff?: readonly string[]; readonly foot?: number };
export type Many<T> = T | readonly T[];

const isCircle = (value: unknown): value is Circle => typeof value === 'object' && value !== null && 'cx' in value && 'cy' in value && 'r' in value;
export const isPlace = (value: unknown): value is Place => numbers(value, 4) || isOutline(value) || isCircle(value);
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
/** A part of the photo put back in its place. */
export function pastedIn(photo: Picture, part: Picture, { left, top }: { readonly left: number; readonly top: number }): Picture {
  const data = new Uint8ClampedArray(photo.data);
  for (let y = 0; y < part.height; y += 1) data.set(part.data.subarray(y * part.width * 4, (y + 1) * part.width * 4), ((y + top) * photo.width + left) * 4);
  return { ...photo, data };
}
/** `made` where the cover is, the photo elsewhere. */
export function laidOver(photo: Picture, made: Picture, cover: Uint8Array): Picture {
  if (made.width !== photo.width || made.height !== photo.height) throw new Error('only: this step makes another size, so it cannot be for one place alone.');
  const data = new Uint8ClampedArray(photo.data);
  for (let p = 0; p < cover.length; p += 1) if (cover[p]) for (let c = 0; c < 4; c += 1) data[p * 4 + c] = photo.data[p * 4 + c]! + (made.data[p * 4 + c]! - photo.data[p * 4 + c]!) * cover[p]! / 255;
  return { ...photo, data };
}
