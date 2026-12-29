/** What a program can say about a mask before anybody uses it, and whether it still holds. */
import { detectAttachedObjectShadow, measureAttachedShadowConfidence } from '@/lib/automation/generalImage/objectShadowGrounding';

import { boxOf, cutCover, printOf, wider, within } from './picture';
import type { Box, Mask, MaskReport, Pixels, Size } from './types';

const SOLID = 128, CLEAR = 25, FULL = 230;
/** The shadow finder was measured on pictures about this large; its reach is a number of pixels. */
const FINDER = 1536;

/** Steps to the nearest pixel for which `is` holds, over sides and corners, up to `most`. */
export function stepsTo(is: (p: number) => boolean, width: number, height: number, most: number): Uint16Array {
  const far = new Uint16Array(width * height).fill(most);
  const near = (p: number, q: number): void => { if (far[q]! + 1 < far[p]!) far[p] = far[q]! + 1; };
  for (let p = 0; p < far.length; p += 1) if (is(p)) far[p] = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; if (x > 0) near(p, p - 1); if (y > 0) { near(p, p - width); if (x > 0) near(p, p - width - 1); if (x < width - 1) near(p, p - width + 1); } }
  for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) { const p = y * width + x; if (x < width - 1) near(p, p + 1); if (y < height - 1) { near(p, p + width); if (x < width - 1) near(p, p + width + 1); if (x > 0) near(p, p + width - 1); } }
  return far;
}
/** `cover`, larger by `by` pixels on every side, solid. */
export const grown = (cover: Uint8Array, width: number, by: number): Uint8Array => Uint8Array.from(stepsTo((p) => cover[p]! >= 40, width, cover.length / width, by + 1), (d) => (d <= by ? 255 : 0));

function piecesIn(cover: Uint8Array, width: number, least: number): number {
  const seen = new Uint8Array(cover.length);
  let count = 0;
  for (let start = 0; start < cover.length; start += 1) {
    if (seen[start] || cover[start]! < SOLID) continue;
    const front = [start];
    let size = 0;
    seen[start] = 1;
    while (front.length) {
      const p = front.pop()!, x = p % width;
      size += 1;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < cover.length && !seen[q] && cover[q]! >= SOLID) { seen[q] = 1; front.push(q); }
    }
    if (size >= least) count += 1;
  }
  return count;
}

/** The shadow a thing throws where it stands. `null` of the finder means that it could not tell, not that there is none. */
export function shadowOf(photo: Pixels, cover: Uint8Array): { readonly state: MaskReport['shadow']; readonly cover: Uint8Array | null } {
  if (Math.max(photo.width, photo.height) > FINDER * 1.5) return { state: 'unknown', cover: null };
  const source = { width: photo.width, height: photo.height, data: new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength) }, found = detectAttachedObjectShadow({ source, core: cover });
  if (!found || !measureAttachedShadowConfidence({ source, core: cover, shadow: found.mask }).confident) return { state: 'unknown', cover: null };
  return { state: 'found', cover: found.mask };
}

/** What can be measured of an outline alone. `looked`: the part of the picture the thing was looked for in. */
export function outlineOn({ height, width }: Size, cover: Uint8Array, looked: Box): Omit<MaskReport, 'shadow'> | null {
  const box = boxOf(cover, width, SOLID);
  if (!box) return null;
  const area = within(wider(box, 2), { height, width }), part = cutCover(cover, width, area), wide = area.right - area.left, high = area.bottom - area.top;
  const deep = Math.max(5, Math.round(Math.max(wide, high) / 90)), far = stepsTo((p) => part[p]! < CLEAR, wide, high, deep + 1);
  let solid = 0, inside = 0, unsure = 0;
  for (let p = 0; p < part.length; p += 1) { if (part[p]! >= SOLID) solid += 1; if (far[p]! > deep) { inside += 1; if (part[p]! < FULL) unsure += 1; } }
  return {
    box, share: solid / (width * height), pieces: piecesIn(part, wide, Math.max(20, solid * 0.01)), unsureInside: inside ? unsure / inside : 0,
    touches: [box.left <= looked.left && 'left' as const, box.top <= looked.top && 'top' as const, box.right >= looked.right && 'right' as const, box.bottom >= looked.bottom && 'bottom' as const].filter((side) => side !== false),
  };
}
export function reportOn(photo: Pixels, cover: Uint8Array, looked: Box): { readonly report: MaskReport; readonly shadow: Uint8Array | null } | null {
  const outline = outlineOn(photo, cover, looked);
  if (!outline) return null;
  const { cover: shadow, state } = shadowOf(photo, cover);
  return { shadow, report: { ...outline, shadow: state } };
}

/** So far inside of what stays an image model may still draw: the edge of a mask is off by some pixels, and light from what goes lies on it. */
export const edgeOfKept = ({ height, width }: Size): number => Math.max(2, Math.round(Math.max(width, height) * 0.008));
/** The pixels a mask lies on. What lies beside it may change: the thing is still there, and the mask still shows where. */
export function underOf(photo: Pixels, cover: Uint8Array): string {
  const under = new Uint32Array(cover.length), whole = new Uint32Array(photo.data.buffer, photo.data.byteOffset, cover.length), deep = edgeOfKept(photo), inside = stepsTo((p) => cover[p]! < 128, photo.width, photo.height, deep + 1);
  let count = 0;
  for (let p = 0; p < cover.length; p += 1) if (inside[p]! > deep) under[count++] = whole[p]!;
  // What is all edge counts to its edge.
  if (!count) for (let p = 0; p < cover.length; p += 1) if (cover[p]! >= SOLID) under[count++] = whole[p]!;
  return printOf([count], under.subarray(0, count));
}
/** The one rule whether a mask still counts: what lies under it is as it was, but for its edge, which is cleaned when something beside it goes. */
export const holds = (mask: Mask, photo: Pixels): boolean => mask.width === photo.width && mask.height === photo.height && underOf(photo, mask.cover) === mask.under;
