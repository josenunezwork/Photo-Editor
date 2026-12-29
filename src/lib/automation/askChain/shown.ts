/** What a model is shown: small pictures and sharp parts of them, outlines of masks, and the places that changed; and where a place it names lies. */
import { blank, boxOf, cut, isEmpty, scaled, wider, whole, within } from './picture';
import { stepsTo } from './maskReport';
import type { Box, Pixels, Size } from './types';

/** One place sets how large a picture goes to a model: a whole one small, a part of it sharp, none ever over `MOST_EDGE`. */
export const EDGE = 640, MOST_EDGE = 1000;
const MARK = [255, 0, 200, 255];
/** What a picture costs, in tokens. */
export const tokensOf = ({ height, width }: Size): number => Math.ceil(width / 28) * Math.ceil(height / 28);

/** What a model saw, and where that lies: `by` pixels of it for one of the frame, across and down; whole pixels make them differ. */
export interface View { readonly pixels: Pixels; readonly of: string; readonly frame: Size; readonly box: Box; readonly by: readonly [number, number] }
export const wholeBy = ({ height, width }: Size): number => Math.min(1, EDGE / Math.max(width, height));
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
/** A place in the words of a model: pixels of the whole picture as it is shown. */
export const told = ({ bottom, left, right, top }: Box, frame: Size): string => { const by = wholeBy(frame); return `[${[left, top, right, bottom].map((at) => Math.round(at * by)).join(', ')}]`; };

/** Light squares where a picture is clear, as everywhere in the app. */
function onSquares(from: Pixels): Pixels {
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

/** Boxes around what `is` marks, those that lie near each other as one, the largest first. */
export function places(is: Uint8Array, width: number, most: number): Box[] {
  const height = is.length / width, cell = Math.max(8, Math.round(Math.max(width, height) / 48)), w = Math.ceil(width / cell), h = Math.ceil(height / cell), on = new Uint8Array(w * h);
  for (let p = 0; p < is.length; p += 1) if (is[p]) on[Math.floor(Math.floor(p / width) / cell) * w + Math.floor(p % width / cell)] = 1;
  const found: { box: Box; cells: number }[] = [];
  for (let start = 0; start < on.length; start += 1) {
    if (on[start] !== 1) continue;
    const front = [start], mine = new Uint8Array(on.length);
    let cells = 0;
    on[start] = 2;
    while (front.length) {
      const p = front.pop()!, x = p % w, y = (p - x) / w;
      mine[p] = 1; cells += 1;
      for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u += 1) if (on[v * w + u] === 1) { on[v * w + u] = 2; front.push(v * w + u); }
    }
    const { bottom, left, right, top } = boxOf(mine, w, 1)!;
    found.push({ box: within({ left: left * cell, top: top * cell, right: right * cell, bottom: bottom * cell }, { width, height }), cells });
  }
  return found.sort((a, b) => b.cells - a.cells).slice(0, most).map(({ box }) => box);
}
/** What changed, in parts small enough to be seen sharp: first those with most of its edge, for that is where one sees it. */
export function closeUps(is: Uint8Array, width: number, most: number, side = 420): Box[] {
  const height = is.length / width, edge = stepsTo((p) => is[p] === 0, width, height, 3), all = places(is, width, 99).flatMap((box) => {
    const across = Math.ceil((box.right - box.left) / side), down = Math.ceil((box.bottom - box.top) / side), dx = (box.right - box.left) / across, dy = (box.bottom - box.top) / down;
    return Array.from({ length: across * down }, (_, n): Box => ({ left: Math.round(box.left + n % across * dx), top: Math.round(box.top + Math.floor(n / across) * dy), right: Math.round(box.left + (n % across + 1) * dx), bottom: Math.round(box.top + (Math.floor(n / across) + 1) * dy) }));
  }).map((box) => { let rim = 0; for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { const far = edge[y * width + x]!; if (far > 0 && far < 3) rim += 1; } return { box, rim }; });
  return all.filter(({ rim }) => rim > 0).sort((one, other) => other.rim - one.rim).slice(0, most).map(({ box }) => box);
}
/** With room around it, so that one sees whether it goes on. */
export const roomy = (box: Box, size: { readonly width: number; readonly height: number }, share = 0.35): Box => { const room = within(wider(box, Math.max(40, Math.round(Math.max(box.right - box.left, box.bottom - box.top) * share))), size); return isEmpty(room) ? whole(size) : room; };
