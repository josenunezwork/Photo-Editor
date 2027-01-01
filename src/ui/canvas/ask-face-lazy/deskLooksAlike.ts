/**
 * Whether layers look in the app as their program saw them finished. Every place counts for itself: a price that is missing is a small part of a photo, and all
 * of what the person wanted. Good layers came out within one level of the finished picture at each of its pixels (measured on 2 and 24 megapixels), so little is let pass.
 */
import type { DeskPixels } from './deskPicture';

/** A place of so many pixels each way. */
const PLACE = 8;
/** Mixing rounds: so many levels are no difference. What goes beyond them is added up over a place, so that much at a few pixels counts like little at all of them. */
const ROUNDING = 2, MOST_IN_A_PLACE = 64;
const PIXELS_A_TURN = 1_000_000;

/** In turns, so that the window goes on. */
export async function looksAlike(a: DeskPixels, b: DeskPixels, signal: AbortSignal): Promise<boolean> {
  const { height, width } = a;
  if (b.width !== width || b.height !== height) return false;
  const wholeA = new Uint32Array(a.data.buffer, a.data.byteOffset, width * height), wholeB = new Uint32Array(b.data.buffer, b.data.byteOffset, width * height), places = new Float64Array(Math.ceil(width / PLACE));
  const rows = Math.max(1, Math.floor(PIXELS_A_TURN / width / PLACE)) * PLACE;
  for (let y = 0; y < height; y += 1) {
    if (y % PLACE === 0) places.fill(0);
    if (y > 0 && y % rows === 0) await new Promise<void>((done) => { setTimeout(done, 0); });
    signal.throwIfAborted();
    for (let p = y * width, x = 0; x < width; x += 1, p += 1) {
      if (wholeA[p] === wholeB[p]) continue;
      const at = p * 4, there = Math.max(a.data[at + 3]!, b.data[at + 3]!) / 255;
      // The color of what nobody sees is no difference.
      const color = Math.max(Math.abs(a.data[at]! - b.data[at]!), Math.abs(a.data[at + 1]! - b.data[at + 1]!), Math.abs(a.data[at + 2]! - b.data[at + 2]!)) * there;
      const off = Math.max(color, Math.abs(a.data[at + 3]! - b.data[at + 3]!)) - ROUNDING;
      if (off > 0 && (places[Math.floor(x / PLACE)]! += off) >= MOST_IN_A_PLACE) return false;
    }
  }
  return true;
}
