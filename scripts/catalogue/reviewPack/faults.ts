import { hash } from '../identity';
import type { Raster } from './picture';

/**
 * Small, visible faults for the hidden checks, each from the method text's "never publish" list. They are made on the
 * shrunk picture, so their size is what the reviewer sees.
 */
export const FAULTS = ['bite', 'cut-end', 'blur', 'old-backdrop', 'pale-backdrop', 'hard-shadow', 'badge'] as const;
export type Fault = typeof FAULTS[number];
/** What was left in the picture though it is not for sale: the usual faults of stuck pictures. The others damage the product. */
export const isLeftover = (fault: Fault): boolean => fault.endsWith('-backdrop') || fault === 'hard-shadow' || fault === 'badge';
/** What stuck pictures keep most often. Without it, the checks say nothing about a reviewer who overlooks it. */
export const COMMONEST: Fault = 'pale-backdrop';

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
const SEEN: Readonly<Record<Fault, number>> = { bite: 0.001, 'cut-end': 0.0035, blur: 0.0035, 'old-backdrop': 0.006, 'pale-backdrop': 0.025, 'hard-shadow': 0.01, badge: 0.01 };
function visible(before: Raster, after: Uint8Array, share: number, levels: number): boolean {
  let count = 0;
  for (let pixel = 0; pixel < before.width * before.height; pixel++) {
    if (Math.max(...[0, 1, 2].map(channel => Math.abs(before.rgba[pixel * 4 + channel]! - after[pixel * 4 + channel]!))) >= levels) count++;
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
    // Uneven, as an outline that went wrong: a perfect circle would name itself.
    const turn = random() * 2 * Math.PI;
    const edgeAt = (x: number, y: number) => { const angle = Math.atan2(y - cy, x - cx); return radius * (0.88 + 0.08 * Math.sin(angle * 3 + turn) + 0.04 * Math.sin(angle * 7 + turn * 2)); };
    const inside: number[] = [];
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, cy + radius); y++) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, cx + radius); x++) if (Math.hypot(x - cx, y - cy) < edgeAt(x, y)) inside.push(y * width + x);
    }
    const gone = inside.filter(pixel => mask[pixel]);
    // Not in a shadow, not on something as pale as the background, and not the whole of a small part. Where the edge is
    // ragged, as on a heap of tea, one more gap looks natural: a plain edge crosses the circle in two radii.
    if (gone.length < area * 0.003 || gone.length > area * 0.03 || gone.length < inside.length * 0.25 || gone.filter(atEdge).length > radius * 2.2
      || gone.reduce((sum, pixel) => sum + difference(rgba, pixel, background), 0) / gone.length < 45) continue;
    const out = new Uint8Array(rgba);
    for (const pixel of inside) paint(out, pixel, background, Math.min(1, edgeAt(pixel % width, Math.floor(pixel / width)) - Math.hypot(pixel % width - cx, Math.floor(pixel / width) - cy)));
    return out;
  }
  return null;
}

const apart = (a: Color, b: Color) => Math.max(...a.map((value, channel) => Math.abs(value - b[channel]!)));
/** Grounds that shop photos often have: gray paper, wood, sand, blue cloth. */
const GROUNDS: readonly Color[] = [[168, 170, 173], [150, 112, 78], [205, 186, 154], [96, 122, 150]];

/** How far a pale leftover is from the picture's ground. Six of fifteen stuck pictures of one real run kept pieces 13 to 29 levels from white. */
const PALEST = 14, STRONGEST = 28;
/** A little of the photo's own ground in the picture's, or a gray where the two are alike or no color that far lies on that side. */
function paleColor(background: Color, photo: Raster, random: () => number): Color {
  const own = border(photo), far = apart(own.color, background), levels = PALEST + 1 + (STRONGEST - PALEST - 1) * random();
  const to = (toward: Color) => background.map((value, channel) => Math.round(value + levels / apart(toward, background) * (toward[channel]! - value))) as unknown as Color;
  const its = own.share >= 0.3 && far >= 8 ? to(own.color) : null;
  // From 245, white is only 10 away: 20 further would be 265, which a byte turns into nearly black.
  return its?.every(value => value >= 0 && value <= 255) ? its : to(background[1] > 127 ? [0, 0, 0] : [255, 255, 255]);
}
/** Whether everything that was painted is as far from the ground as a pale leftover, read from the picture itself. */
export function isPale(before: Raster, after: Uint8Array, background: Color): boolean {
  for (let pixel = 0; pixel < before.width * before.height; pixel++) {
    if ([0, 1, 2].every(channel => before.rgba[pixel * 4 + channel] === after[pixel * 4 + channel])) continue;
    const levels = difference(after, pixel, background);
    if (levels < PALEST || levels > STRONGEST) return false;
  }
  return true;
}
/** A strong color all along one part of the outline. */
function strongColor(background: Color, photo: Raster, random: () => number): Color {
  const own = border(photo), plain = own.share >= 0.3 && apart(own.color, background) >= 40;
  // A photo on the same ground as its picture has none of its own to leave behind.
  return plain ? own.color : shuffled(GROUNDS.filter(ground => apart(ground, background) >= 40), random)[0]!;
}

/** Ground of the photo that stayed beside a part of the product: a thin sliver of a strong color, or a broad pale patch with an uneven edge. */
function oldBackdrop(picture: Raster, background: Color, { mask, left, top, right, bottom }: Product, photo: Raster, pale: boolean, random: () => number): Uint8Array {
  const color = (pale ? paleColor : strongColor)(background, photo, random);
  const { width, height, rgba } = picture, share = pale ? 0.1 + 0.05 * random() : 0.014 + 0.01 * random(), thick = Math.max(4, Math.round(Math.max(width, height) * share)), waves = random() * 2 * Math.PI;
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
    band.push(...next.filter(at => {
      const angle = Math.atan2(Math.floor(at / width) - cy, at % width - cx), uneven = 0.75 + 0.15 * Math.sin(angle * 7 + waves) + 0.1 * Math.sin(angle * 17 + waves * 3);
      return (angle - start + 4 * Math.PI) % (2 * Math.PI) < span && (!pale || step < thick * uneven);
    }));
  }
  const out = new Uint8Array(rgba);
  for (const pixel of band) paint(out, pixel, color, 1);
  return out;
}

/** The product's own shape again, beside it and darker, with a sharp edge. */
function hardShadow({ width, height, rgba }: Raster, { mask, left, top, right, bottom }: Product, random: () => number): Uint8Array {
  const reach = Math.min(right - left, bottom - top) * (0.12 + 0.08 * random()), dx = Math.round(random() < 0.5 ? -reach : reach), dy = Math.round(reach * (0.2 + 0.3 * random()));
  const out = new Uint8Array(rgba), strength = 0.35 + 0.15 * random();
  for (let y = Math.max(0, dy); y < height; y++) for (let x = Math.max(0, dx); x < Math.min(width, width + dx); x++) {
    const pixel = y * width + x;
    if (!mask[pixel] && mask[(y - dy) * width + x - dx]) paint(out, pixel, [30, 30, 34], strength);
  }
  return out;
}

/** Each letter as strokes on a grid 2 wide and 4 high. */
const LETTERS: Readonly<Record<string, readonly (readonly (readonly [number, number])[])[]>> = {
  S: [[[2, 0], [0, 0], [0, 2], [2, 2], [2, 4], [0, 4]]], A: [[[0, 4], [1, 0], [2, 4]], [[0.4, 2.6], [1.6, 2.6]]], L: [[[0, 0], [0, 4], [2, 4]]],
  E: [[[2, 0], [0, 0], [0, 4], [2, 4]], [[0, 2], [1.6, 2]]], N: [[[0, 4], [0, 0], [2, 4], [2, 0]]], W: [[[0, 0], [0.5, 4], [1, 1.5], [1.5, 4], [2, 0]]],
};
const BADGES: readonly Color[] = [[200, 30, 40], [20, 90, 170], [20, 120, 70]];

/** A round shop badge with a word on it, in the corner beside the product that has the most room. */
function badge({ width, height, rgba }: Raster, background: Color, { mask }: Product, random: () => number): Uint8Array {
  const radius = Math.min(width, height) * (0.09 + 0.03 * random()), gap = radius * 1.35;
  const covered = ([cx, cy]: readonly [number, number]) => {
    let count = 0;
    for (let y = Math.ceil(cy - radius); y <= cy + radius; y++) for (let x = Math.ceil(cx - radius); x <= cx + radius; x++) if (mask[y * width + x]) count++;
    return count;
  };
  const corners = shuffled([[gap, gap], [width - gap, gap], [gap, height - gap], [width - gap, height - gap]] as const, random);
  const [cx, cy] = [...corners].sort((a, b) => covered(a) - covered(b))[0]!;
  const color = shuffled(BADGES.filter(one => apart(one, background) >= 60), random)[0]!, word = random() < 0.5 ? 'SALE' : 'NEW';
  // Letters are 2 wide and 1 apart.
  const unit = radius * 1.4 / (word.length * 3 - 1), startX = cx - unit * (word.length * 3 - 1) / 2, startY = cy - unit * 2;
  const strokes = [...word].flatMap((letter, index) => LETTERS[letter]!.flatMap(line => line.slice(1).map((to, at) =>
    [line[at]!, to].map(([x, y]) => [startX + (index * 3 + x) * unit, startY + y * unit] as const))));
  const toStroke = (x: number, y: number) => Math.min(...strokes.map(([a, b]) => {
    const [ax, ay] = a!, [bx, by] = b!, along = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
    return Math.hypot(x - ax - along * (bx - ax), y - ay - along * (by - ay));
  }));
  const out = new Uint8Array(rgba), soft = (value: number) => Math.max(0, Math.min(1, value + 0.5));
  for (let y = Math.ceil(cy - radius - 1); y <= cy + radius + 1; y++) for (let x = Math.ceil(cx - radius - 1); x <= cx + radius + 1; x++) {
    const pixel = y * width + x;
    paint(out, pixel, color, soft(radius - Math.hypot(x - cx, y - cy)));
    paint(out, pixel, [255, 255, 255], soft(unit * 0.35 - toStroke(x, y)));
  }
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
  const { width, rgba } = picture, size = Math.max(40, Math.round(Math.min(right - left, bottom - top) * 0.17));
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
    const pixel = (by + y) * width + bx + x, fade = Math.max(0, Math.min(1, (size / 2 - Math.hypot(x - size / 2, y - size / 2)) / (size * 0.12)));
    paint(out, pixel, [from[pixel * 4]!, from[pixel * 4 + 1]!, from[pixel * 4 + 2]!], fade);
  }
  return out;
}

/** The picture with that fault in it, or null when this picture cannot show it plainly. `photo` is its original. */
export function withFault(picture: Raster, photo: Raster, fault: Fault, random: () => number): Raster | null {
  const { color, share } = border(picture);
  const found = share >= 0.8 ? product(picture, color) : null;
  if (!found) return null;
  const make: Readonly<Record<Fault, () => Uint8Array | null>> = {
    bite: () => bite(picture, color, found, random), 'cut-end': () => cutEnd(picture, color, found, random), blur: () => blur(picture, found),
    'old-backdrop': () => oldBackdrop(picture, color, found, photo, false, random),
    'pale-backdrop': () => oldBackdrop(picture, color, found, photo, true, random), 'hard-shadow': () => hardShadow(picture, found, random), badge: () => badge(picture, color, found, random),
  };
  const rgba = make[fault]();
  if (rgba && fault === 'pale-backdrop' && !isPale(picture, rgba, color)) return null;
  return rgba && visible(picture, rgba, SEEN[fault], fault === COMMONEST ? PALEST : 24) ? { ...picture, rgba } : null;
}
