/**
 * What code of a program's own makes is a plain grid of numbers in rows, four for each pixel of a picture and one for each of a mask, in whatever
 * list the code has them. Both go in wherever a picture or a place goes. Numbers go from 0 to 255; where none is above 1 they are shares from 0 to 1.
 */
import type { Picture } from './pictures';

interface Rows { readonly width: number; readonly height: number; readonly data: ArrayLike<number>; readonly left?: number; readonly top?: number }
/** A side of a picture: a whole number of pixels, 0 or more. */
export const isSide = (side: unknown): side is number => Number.isInteger(side) && (side as number) >= 0;
function rowsIn(value: unknown, perPixel: number): Rows | null {
  if (typeof value !== 'object' || value === null || !('data' in value) || !('width' in value) || !('height' in value)) return null;
  const { data, height, width } = value as { readonly data: unknown; readonly width: unknown; readonly height: unknown };
  if (!isSide(width) || !isSide(height) || !(Array.isArray(data) || (ArrayBuffer.isView(data) && !(data instanceof DataView)))) return null;
  return (data as ArrayLike<number>).length === width * height * perPixel && (data as ArrayLike<number>).length > 0 ? value as Rows : null;
}
const isShares = (data: ArrayLike<number>): boolean => { for (let at = 0; at < data.length; at += 1) if (data[at]! > 1) return false; return true; };
function inBytes(data: ArrayLike<number>): Uint8ClampedArray<ArrayBuffer> { const by = isShares(data) ? 255 : 1, out = new Uint8ClampedArray(data.length); for (let at = 0; at < out.length; at += 1) out[at] = Number(data[at]) * by; return out; }

/** Whether it is one, without looking at its numbers. */
export const isPictureGrid = (value: unknown): boolean => rowsIn(value, 4) !== null, isCoverGrid = (value: unknown): boolean => rowsIn(value, 1) !== null;
export function asPicture(value: unknown): Picture | null {
  const rows = rowsIn(value, 4);
  if (!rows) return null;
  const { data, height, left, top, width } = rows, isPlain = Number.isFinite(left) && Number.isFinite(top);
  // One that is in form already is handed on itself: what is known of it hangs on it.
  if (data instanceof Uint8ClampedArray) return isPlain ? rows as Picture : { ...rows, left: 0, top: 0 } as Picture;
  return { width, height, left: isPlain ? left! : 0, top: isPlain ? top! : 0, data: inBytes(data) };
}
export function asCover(value: unknown): { readonly width: number; readonly height: number; readonly data: Uint8Array } | null {
  const rows = rowsIn(value, 1);
  if (!rows) return null;
  const { data, height, width } = rows;
  if (data instanceof Uint8Array && !isShares(data)) return { width, height, data };
  const own = inBytes(data);
  return { width, height, data: new Uint8Array(own.buffer) };
}
