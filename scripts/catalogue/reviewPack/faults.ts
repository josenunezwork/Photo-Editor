import { hash } from '../identity';
import type { Raster } from './picture';

/**
 * Small, visible faults for the hidden checks, each from the method text's "never publish" list. They are made on the
 * shrunk picture, so their size is what the reviewer sees.
 */
export const FAULTS = ['bite', 'old-backdrop', 'cut-end', 'blur'] as const;
export type Fault = typeof FAULTS[number];

/** Numbers from 0 to 1 that are the same for the same seed on every machine. */
export function seeded(seed: string): () => number {
  let turn = 0;
  return () => Number.parseInt(hash(`${seed}:${turn++}`).slice(0, 12), 16) / 2 ** 48;
}
export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const list = [...items];
  for (let index = list.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [list[index], list[other]] = [list[other]!, list[index]!];
  }
  return list;
}

type Color = readonly [number, number, number];
const difference = (rgba: Uint8Array, pixel: number, color: Color) => Math.max(...color.map((value, channel) => Math.abs(rgba[pixel * 4 + channel]! - value)));

/** The color of the picture's border, and how much of the border has it. */
function border({ width, height, rgba }: Raster): { color: Color; share: number } {
  const pixels: number[] = [];
  for (let x = 0; x < width; x++) pixels.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) pixels.push(y * width, y * width + width - 1);
  const middle = (channel: number) => pixels.map(pixel => rgba[pixel * 4 + channel]!).sort((a, b) => a - b)[pixels.length >> 1]!;
  const color: Color = [middle(0), middle(1), middle(2)];
  return { color, share: pixels.filter(pixel => difference(rgba, pixel, color) <= 12).length / pixels.length };
}

interface Product { readonly mask: Uint8Array; readonly area: number; readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
/** The largest piece that is not the background, or null when the background is not plain or the piece says little. */
function product({ width, height, rgba }: Raster, background: Color): Product | null {
  const label = new Int32Array(width * height), stack: number[] = [];
  let best = 0, area = 0;
  for (let start = 0, id = 0; start < label.length; start++) {
    if (label[start] || difference(rgba, start, background) <= 14) continue;
    let count = 0;
    label[start] = ++id;
    stack.push(start);
    while (stack.length) {
      const at = stack.pop()!, x = at % width;
      count++;
      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
        if (next < 0 || next >= label.length || label[next] || difference(rgba, next, background) <= 14) continue;
        label[next] = id;
        stack.push(next);
      }
    }
    if (count > area) { area = count; best = id; }
  }
  if (area < label.length * 0.02 || area > label.length * 0.95) return null;
  const mask = Uint8Array.from(label, id => id === best ? 1 : 0);
  let left = width, top = height, right = -1, bottom = -1;
  for (let at = 0; at < mask.length; at++) if (mask[at]) {
    const x = at % width, y = (at - x) / width;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return { mask, area, left, top, right, bottom };
}

/** Paints `amount` of a color, 0 to 1, over a pixel. */
function paint(rgba: Uint8Array, pixel: number, color: Color, amount: number) {
  for (let channel = 0; channel < 3; channel++) rgba[pixel * 4 + channel] = Math.round(rgba[pixel * 4 + channel]! + amount * (color[channel]! - rgba[pixel * 4 + channel]!));
}

/**
 * How much of the picture has to look clearly different, at the least. By eye over every fault on 28 real Ready pictures:
 * smaller blurs and cuts were missed or looked natural, and a check that a careful person fails says nothing.
 */
const SEEN: Readonly<Record<Fault, number>> = { bite: 0.001, 'old-backdrop': 0.0035, 'cut-end': 0.0035, blur: 0.0035 };
function visible(before: Raster, after: Uint8Array, share: number): boolean {
  let count = 0;
  for (let pixel = 0; pixel < before.width * before.height; pixel++) {
    if (Math.max(...[0, 1, 2].map(channel => Math.abs(before.rgba[pixel * 4 + channel]! - after[pixel * 4 + channel]!))) >= 24) count++;
  }
  return count >= share * before.width * before.height;
}

function bite(picture: Raster, background: Color, { mask, area }: Product, random: () => number): Uint8Array | null {
  const { width, height, rgba } = picture;
  const atEdge = (at: number) => mask[at] !== 0 && [at - 1, at + 1, at - width, at + width].some(next => !mask[next]);
  const outline = [...mask.keys()].filter(atEdge);
  for (let attempt = 0; attempt < 60; attempt++) {
    const at = outline[Math.floor(random() * outline.length)]!, cx = at % width, cy = (at - cx) / width;
    // Half of the circle lies outside the product.
    const radius = Math.max(12, Math.sqrt(2 * area * (0.005 + 0.008 * random()) / Math.PI));
    const inside: number[] = [];
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, cy + radius); y++) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, cx + radius); x++) if (Math.hypot(x - cx, y - cy) < radius) inside.push(y * width + x);
    }
    const gone = inside.filter(pixel => mask[pixel]);
    // Not in a shadow, not on something as pale as the background, and not the whole of a small part. Where the edge is
    // ragged, as on a heap of tea, one more gap looks natural: a plain edge crosses the circle in two radii.
    if (gone.length < area * 0.003 || gone.length > area * 0.03 || gone.length < inside.length * 0.25 || gone.filter(atEdge).length > radius * 2.6
      || gone.reduce((sum, pixel) => sum + difference(rgba, pixel, background), 0) / gone.length < 45) continue;
    const out = new Uint8Array(rgba);
    for (const pixel of inside) paint(out, pixel, background, Math.min(1, radius - Math.hypot(pixel % width - cx, Math.floor(pixel / width) - cy)));
    return out;
  }
  return null;
}

function oldBackdrop(picture: Raster, background: Color, { mask, left, top, right, bottom }: Product, photo: Raster, random: () => number): Uint8Array | null {
  const { color, share } = border(photo);
  if (share < 0.3 || Math.max(...color.map((value, channel) => Math.abs(value - background[channel]!))) < 40) return null;
  const { width, height, rgba } = picture, thick = Math.max(4, Math.round(Math.max(width, height) * 0.005));
  let edge = [...mask.keys()].filter(at => mask[at]);
  const reach = new Uint8Array(mask), band: number[] = [], start = random() * 2 * Math.PI, span = Math.PI * (0.35 + 0.25 * random());
  const cx = (left + right) / 2, cy = (top + bottom) / 2;
  for (let step = 0; step < thick; step++) {
    const next: number[] = [];
    for (const at of edge) {
      const x = at % width;
      for (const beside of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
        if (beside < 0 || beside >= width * height || reach[beside]) continue;
        reach[beside] = 1;
        next.push(beside);
      }
    }
    edge = next;
    band.push(...next.filter(at => (Math.atan2(Math.floor(at / width) - cy, at % width - cx) - start + 4 * Math.PI) % (2 * Math.PI) < span));
  }
  const out = new Uint8Array(rgba);
  for (const pixel of band) paint(out, pixel, color, 1);
  return out;
}

function cutEnd(picture: Raster, background: Color, { mask, left, top, right, bottom }: Product, random: () => number): Uint8Array | null {
  const { width, rgba } = picture;
  for (const side of shuffled(['left', 'top', 'right', 'bottom'] as const, random)) {
    const across = side === 'left' || side === 'right', extent = across ? right - left + 1 : bottom - top + 1;
    const depth = Math.max(12, Math.round(extent * (0.03 + 0.03 * random())));
    if (depth > extent * 0.08) continue;
    const line = (step: number) => {
      const pixels: number[] = [];
      if (across) { const x = side === 'left' ? left + step : right - step; for (let y = top; y <= bottom; y++) pixels.push(y * width + x); }
      else { const y = side === 'top' ? top + step : bottom - step; for (let x = left; x <= right; x++) pixels.push(y * width + x); }
      return pixels;
    };
    const isSolid = (pixel: number) => mask[pixel] !== 0 && difference(rgba, pixel, background) >= 45;
    const solid = (step: number) => line(step).filter(isSolid).length;
    // An end that is flat already looks the same when it is cut flat: only a round or narrow one shows the cut.
    const atCut = solid(depth);
    if (atCut < 24 || solid(1) > atCut * 0.7) continue;
    // Loose pieces, such as a heap of tea, show no cut: it has to go mostly through one part.
    let run = 0, longest = 0;
    for (const pixel of line(depth)) longest = Math.max(longest, run = isSolid(pixel) ? run + 1 : 0);
    if (longest < atCut * 0.6) continue;
    const out = new Uint8Array(rgba);
    for (let step = 0; step < depth; step++) for (const pixel of line(step)) paint(out, pixel, background, 1);
    return out;
  }
  return null;
}

function blur(picture: Raster, { mask, left, top, right, bottom }: Product): Uint8Array | null {
  const { width, rgba } = picture, size = Math.max(36, Math.round(Math.min(right - left, bottom - top) * 0.15));
  const gray = (pixel: number) => (rgba[pixel * 4]! + rgba[pixel * 4 + 1]! * 2 + rgba[pixel * 4 + 2]!) / 4;
  let best = 0, bx = 0, by = 0;
  for (let y = top; y + size <= bottom; y += size >> 2) for (let x = left; x + size <= right; x += size >> 2) {
    let detail = 0, inside = 0;
    for (let dy = 0; dy < size; dy += 2) for (let dx = 0; dx < size; dx += 2) {
      const pixel = (y + dy) * width + x + dx;
      if (!mask[pixel]) continue;
      inside++;
      detail += Math.abs(gray(pixel) - gray(pixel + 1)) + Math.abs(gray(pixel) - gray(pixel + width));
    }
    if (inside >= (size / 2) ** 2 * 0.95 && detail > best) { best = detail; bx = x; by = y; }
  }
  if (!best) return null;
  const out = new Uint8Array(rgba), reach = Math.max(4, Math.round(size / 10));
  let from = rgba;
  // Three box blurs one after another look like a soft lens, not like tiles.
  for (let pass = 0; pass < 3; pass++) {
    const to = new Uint8Array(from);
    for (let y = by; y < by + size; y++) for (let x = bx; x < bx + size; x++) for (let channel = 0; channel < 3; channel++) {
      let sum = 0, count = 0;
      for (let dy = -reach; dy <= reach; dy += 2) for (let dx = -reach; dx <= reach; dx += 2) {
        const px = x + dx, py = y + dy;
        if (px < 0 || py < 0 || px >= width || py >= picture.height) continue;
        sum += from[(py * width + px) * 4 + channel]!;
        count++;
      }
      to[(y * width + x) * 4 + channel] = Math.round(sum / count);
    }
    from = to;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const pixel = (by + y) * width + bx + x, fade = Math.min(1, Math.min(x, y, size - 1 - x, size - 1 - y) / (size * 0.12));
    paint(out, pixel, [from[pixel * 4]!, from[pixel * 4 + 1]!, from[pixel * 4 + 2]!], fade);
  }
  return out;
}

/** The picture with that fault in it, or null when this picture cannot show it plainly. `photo` is its original. */
export function withFault(picture: Raster, photo: Raster, fault: Fault, random: () => number): Raster | null {
  const { color, share } = border(picture);
  const found = share >= 0.8 ? product(picture, color) : null;
  if (!found) return null;
  const rgba = fault === 'bite' ? bite(picture, color, found, random)
    : fault === 'old-backdrop' ? oldBackdrop(picture, color, found, photo, random)
      : fault === 'cut-end' ? cutEnd(picture, color, found, random) : blur(picture, found);
  return rgba && visible(picture, rgba, SEEN[fault]) ? { ...picture, rgba } : null;
}
