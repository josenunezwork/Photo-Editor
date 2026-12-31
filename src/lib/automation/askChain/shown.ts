/** What a model is shown: small pictures and sharp parts of them, outlines of masks, and the places that changed; and where a place it names lies. */
import { seenEdge } from '@/lib/automation/programBox/seenUnit';

import { blank, cut, isEmpty, scaled, wider, whole, within } from './picture';
import { stepsTo } from './stepsTo';
import type { Box, Pixels, Size } from './types';

/** One place sets how large a picture goes to a model: a whole one small, a part of it sharp, none ever over `MOST_EDGE`. */
export const EDGE = 640, MOST_EDGE = 1000;
const MARK = [255, 0, 200, 255];

/** What a model saw, and where that lies: `by` pixels of it for one of the frame, across and down; whole pixels make them differ. */
export interface View { readonly pixels: Pixels; readonly of: string; readonly frame: Size; readonly box: Box; readonly by: readonly [number, number] }
export const wholeBy = ({ height, width }: Size): number => Math.min(1, seenEdge(3) / Math.max(width, height));
export function view(from: Pixels, of: string, box: Box = whole(from), edge = EDGE, isPart = box.right - box.left < from.width || box.bottom - box.top < from.height): View {
  const pixels = onSquares(scaled(cut(from, box), edge, isPart ? 2 : 1));
  return { pixels, of, frame: { width: from.width, height: from.height }, box, by: [pixels.width / (box.right - box.left), pixels.height / (box.bottom - box.top)] };
}
/** From pixels of what was seen to pixels of the frame. Null when it lies outside of what was seen: then it was meant in other pixels. */
export function placeIn({ box: { left, top }, by, pixels: { height, width } }: View, points: readonly (readonly [number, number])[]): [number, number][] | null {
  const over = 0.03;
  return points.every(([x, y]) => x >= -width * over && y >= -height * over && x <= width * (1 + over) && y <= height * (1 + over)) ? points.map(([x, y]) => [left + x / by[0], top + y / by[1]]) : null;
}
/** A box from pixels of what was seen to the frame. */
export function boxAt(view: View, { bottom, left, right, top }: Box): Box | null {
  const at = placeIn(view, [[left, top], [right, bottom]]);
  return at && within({ left: at[0]![0], top: at[0]![1], right: at[1]![0], bottom: at[1]![1] }, view.frame);
}
/** A place in the words of a model: pixels of the whole picture as it is shown. Times the share, where `toldPlace` divides by the unit: a side that falls on a half is told otherwise by the two, 33 of 2816 across as 8 and as 7. */
export const told = ({ bottom, left, right, top }: Box, frame: Size): string => { const by = wholeBy(frame); return `[${[left, top, right, bottom].map((at) => Math.round(at * by)).join(', ')}]`; };

/** Light squares where a picture is clear, as everywhere in the app. */
export function onSquares(from: Pixels): Pixels {
  const out = blank(from.width, from.height);
  for (let p = 0; p < from.width * from.height; p += 1) {
    const x = p % from.width, y = (p - x) / from.width, ground = (Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? 214 : 240, a = from.data[p * 4 + 3]! / 255;
    for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = from.data[p * 4 + c]! * a + ground * (1 - a);
    out.data[p * 4 + 3] = 255;
  }
  return out;
}

/** The picture with a thin outline of a mask on it. Nothing else changes: a shadow beside the thing must be seen. */
export function outlined(from: Pixels, cover: Uint8Array): Pixels {
  const out = { ...from, data: new Uint8ClampedArray(from.data) }, thick = Math.max(1, Math.round(Math.max(from.width, from.height) / 500));
  const far = stepsTo((p) => cover[p]! >= 128, from.width, from.height, thick + 1);
  for (let p = 0; p < cover.length; p += 1) if (far[p]! >= 1 && far[p]! <= thick) out.data.set(MARK, p * 4);
  return out;
}

/** With room around it, so that one sees whether it goes on. */
export const roomy = (box: Box, size: { readonly width: number; readonly height: number }, share = 0.35): Box => { const room = within(wider(box, Math.max(40, Math.round(Math.max(box.right - box.left, box.bottom - box.top) * share))), size); return isEmpty(room) ? whole(size) : room; };
/** What is sent of a photo: one place goes with ground around it, as sharp as it is. */
export const sentOf = (at: Box | null, photo: Pixels): Box => (at ? roomy(at, photo, 0.5) : whole(photo));
