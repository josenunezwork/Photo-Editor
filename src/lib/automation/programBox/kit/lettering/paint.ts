/** Shapes with soft edges, painted into a picture: a shape is how far a point lies outside of it, in pixels. */
import type { Box, Picture, Rgb } from '@/lib/automation/programBox/kit/pictures';

export type Shape = (x: number, y: number) => number;
export const clamp = (value: number, least = 0, most = 1): number => Math.min(most, Math.max(least, value));

export const disc = (cx: number, cy: number, r: number): Shape => (x, y) => Math.hypot(x - cx, y - cy) - r;
export const rounded = ({ bottom, left, right, top }: Box, r: number): Shape => (x, y) => {
  const dx = Math.abs(x - (left + right) / 2) - (right - left) / 2 + r, dy = Math.abs(y - (top + bottom) / 2) - (bottom - top) / 2 + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
};
export const line = (x1: number, y1: number, x2: number, y2: number, thick: number): Shape => {
  const dx = x2 - x1, dy = y2 - y1, long = dx * dx + dy * dy || 1;
  return (x, y) => { const at = clamp(((x - x1) * dx + (y - y1) * dy) / long); return Math.hypot(x - x1 - dx * at, y - y1 - dy * at) - thick / 2; };
};
/** A shape of straight sides whose corners go round by `r`. */
export const sided = (points: readonly (readonly [number, number])[], r = 0): Shape => (x, y) => {
  let near = Infinity, isIn = false;
  for (const [n, [ax, ay]] of points.entries()) {
    const [bx, by] = points[(n + 1) % points.length]!, ex = bx - ax, ey = by - ay, at = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey));
    near = Math.min(near, Math.hypot(x - ax - ex * at, y - ay - ey * at));
    if (ay > y !== by > y && x < (ex * (y - ay)) / ey + ax) isIn = !isIn;
  }
  return (isIn ? -near : near) - r;
};
export const without = (shape: Shape, hole: Shape): Shape => (x, y) => Math.max(shape(x, y), -hole(x, y));

function lay(data: Uint8ClampedArray, at: number, [r, g, b]: Rgb, share: number): void {
  const under = data[at + 3]! / 255, sum = share + under * (1 - share);
  if (!sum) return;
  for (const [n, value] of [r, g, b].entries()) data[at + n] = (value * share + data[at + n]! * under * (1 - share)) / sum;
  data[at + 3] = sum * 255;
}
/** What is painted into a picture, a second time: `over` gets it by itself, `under` what belongs to the photo below it. Only for whoever goes on with the words alone. */
export interface Apart { readonly over: Picture; readonly under: Picture }
export const apartOf = new WeakMap<object, Apart>();
/** `cover` gives 0 to 1 for the middle of each pixel in the box. */
export function paint(into: Picture, box: Box, color: Rgb, cover: Shape, isGround = false): void {
  const { data, height, width } = into, own = apartOf.get(into)?.[isGround ? 'under' : 'over'].data;
  for (let y = Math.max(0, Math.floor(box.top)); y < Math.min(height, box.bottom); y += 1) for (let x = Math.max(0, Math.floor(box.left)); x < Math.min(width, box.right); x += 1) {
    const share = cover(x + 0.5, y + 0.5);
    if (share > 0.002) { lay(data, (y * width + x) * 4, color, share); if (own) lay(own, (y * width + x) * 4, color, share); }
  }
}
export const wider = ({ bottom, left, right, top }: Box, by: number, byY = by): Box => ({ left: left - by, top: top - byY, right: right + by, bottom: bottom + byY });
export const shape = (into: Picture, box: Box, color: Rgb, one: Shape, opacity = 1): void => { paint(into, wider(box, 2), color, (x, y) => clamp(0.5 - one(x, y)) * opacity); };
/** The soft shadow of a paper that lies there: a little lower, gone after `soft` pixels. */
export const softShadow = (into: Picture, box: Box, one: Shape, soft: number, opacity = 0.26): void => {
  paint(into, wider(box, soft * 2), [0, 0, 0], (x, y) => { const off = clamp(0.5 - one(x, y - soft * 0.4) / (soft * 2)); return off * off * (3 - 2 * off) * opacity; });
};
/** Black letters laid in a color. */
export function letter(into: Picture, from: Picture, left: number, top: number, color: Rgb): void {
  paint(into, { left, top, right: left + from.width, bottom: top + from.height }, color, (x, y) => { const px = Math.floor(x) - left, py = Math.floor(y) - top; return px < 0 || py < 0 || px >= from.width || py >= from.height ? 0 : from.data[(py * from.width + px) * 4 + 3]! / 255; });
}
