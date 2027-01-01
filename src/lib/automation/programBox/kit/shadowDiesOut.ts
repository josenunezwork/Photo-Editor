/** A shadow has died out where its picture ends: as soon as that picture lies on a larger one, a card or a page, one would see a straight line there. The Python tools do the same (`_inside` in desktop/python/cg/shadows.py). */
import { footOf } from './lampShadow';
import { inkBox, type Picture } from './pictures';
import { markShadow } from './whole';

/** Of 255: fainter than this nobody sees where it ends. */
const SEEN = 1.5;
/** Over so many heights of its thing it dies out, for as dark as it still is at the border. Half of that still shows an edge. */
const SLOWLY = 8;

/** The shadow of a thing, or the one of several, in a picture of this size. Where it would go on past a border it gets fainter from far in, but no farther in than where the thing stands, or that would float; one that ends by itself stays as it is. */
export function diesOut<T extends Picture>(shade: T, things: Picture | readonly Picture[], size: { readonly width: number; readonly height: number }, on: 'floor' | 'wall' = 'floor'): T {
  const all = ('data' in things ? [things] : things).flatMap((thing) => { const ink = inkBox(thing), foot = on === 'floor' ? footOf(thing) : null; return ink ? [foot ? { ...ink, left: foot[0] + thing.left, right: foot[1] + thing.left } : ink] : []; });
  if (!all.length) return shade;
  const stands = { left: Math.min(...all.map((one) => one.left)), top: Math.min(...all.map((one) => one.top)), right: Math.max(...all.map((one) => one.right)), bottom: Math.max(...all.map((one) => one.bottom)) };
  const high = stands.bottom - stands.top, { data, height, width } = shade, x0 = Math.round(shade.left), y0 = Math.round(shade.top);
  const left = Math.max(0, -x0), top = Math.max(0, -y0), right = Math.min(width, size.width - x0), bottom = Math.min(height, size.height - y0);
  if (right <= left || bottom <= top) return shade;
  let made: Uint8ClampedArray | null = null;
  const alpha = (x: number, y: number): number => (made ?? data)[(y * width + x) * 4 + 3]!;
  const sides = [
    { isAcross: true, isFirst: true, room: stands.left - Math.max(0, x0) },
    { isAcross: true, isFirst: false, room: x0 + right - stands.right },
    { isAcross: false, isFirst: true, room: stands.top - Math.max(0, y0) },
    { isAcross: false, isFirst: false, room: y0 + bottom - stands.bottom },
  ] as const;
  for (const { isAcross, isFirst, room } of sides) {
    const line = isAcross ? (isFirst ? left : right - 1) : isFirst ? top : bottom - 1;
    let dark = 0;
    if (isAcross) for (let y = top; y < bottom; y += 1) dark = Math.max(dark, alpha(line, y)); else for (let x = left; x < right; x += 1) dark = Math.max(dark, alpha(x, line));
    if (dark <= SEEN || room <= 0) continue;
    const reach = Math.min(room, Math.max(1, SLOWLY * dark / 255 * high));
    made ??= new Uint8ClampedArray(data);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const at = isAcross ? x : y, share = Math.min(1, Math.max(0, ((isFirst ? at - line : line - at) + 0.5) / reach));
      if (share < 1) made[(y * width + x) * 4 + 3] = alpha(x, y) * share * share * (3 - 2 * share);
    }
  }
  return made ? markShadow({ ...shade, data: made }) : shade;
}
