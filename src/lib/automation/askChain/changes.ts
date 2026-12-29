/** The places at which something changed, each on its own, so that one can be taken and another given back. */
import type { Box } from './types';

/** Of the picture: what is smaller belongs to the place next to it, like a crumb to the other crumbs. */
const SMALL = 0.0015, NEAR = 0.05;

/** `at`: the number of its place for each pixel, from 1; the largest places first, and what lies near one belongs to it when it is small. All of `is` belongs to some place. */
export function placesOf(is: Uint8Array, width: number, most: number): { readonly at: Uint8Array; readonly boxes: readonly Box[] } {
  const height = is.length / width, label = new Uint32Array(is.length), found: { n: number; size: number; box: { left: number; top: number; right: number; bottom: number } }[] = [], front: number[] = [];
  for (let start = 0; start < is.length; start += 1) {
    if (!is[start] || label[start]) continue;
    const n = found.length + 1, box = { left: width, top: height, right: 0, bottom: 0 };
    let size = 0;
    label[start] = n; front.push(start);
    while (front.length) {
      const p = front.pop()!, x = p % width, y = (p - x) / width;
      size += 1; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1);
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < is.length && is[q] && !label[q]) { label[q] = n; front.push(q); }
    }
    found.push({ n, size, box });
  }
  const groups = found.map(({ box, n, size }) => ({ all: [n], size, box: { ...box } })).sort((one, other) => other.size - one.size), away = (one: Box, other: Box): number => Math.max(0, one.left - other.right, other.left - one.right, one.top - other.bottom, other.top - one.bottom);
  // The smallest first goes to the nearest: when it is small and near, or when there are too many.
  for (;;) {
    const last = groups.at(-1);
    if (groups.length < 2 || !last) break;
    const next = groups.slice(0, -1).reduce((best, one) => (away(one.box, last.box) < away(best.box, last.box) ? one : best)), isSmall = last.size < is.length * SMALL && away(next.box, last.box) < Math.max(width, height) * NEAR;
    if (!isSmall && groups.length <= most) { const more = groups.findIndex((one, n) => n > 0 && one.size < is.length * SMALL && groups.some((other) => other !== one && other.size >= one.size && away(other.box, one.box) < Math.max(width, height) * NEAR)); if (more < 0) break; groups.push(...groups.splice(more, 1)); continue; }
    next.all.push(...last.all); next.size += last.size;
    next.box = { left: Math.min(next.box.left, last.box.left), top: Math.min(next.box.top, last.box.top), right: Math.max(next.box.right, last.box.right), bottom: Math.max(next.box.bottom, last.box.bottom) };
    groups.pop();
    groups.sort((one, other) => other.size - one.size);
  }
  const of = new Uint8Array(found.length + 1);
  groups.forEach(({ all }, n) => { for (const one of all) of[one] = n + 1; });
  return { at: Uint8Array.from(label, (n) => of[n]!), boxes: groups.map(({ box }) => box) };
}
