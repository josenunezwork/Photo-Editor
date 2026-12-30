/**
 * The separate things on a photo. Ground is what can be reached from the edge of the photo without crossing a sharp step, so
 * a soft shadow belongs to it and a gray thing on a gray ground does not. What a thing is called stays the writer's word.
 */
import { dimensionText } from '@/lib/shell/copyFormat';
import { checkedPicture, colorText, cut, measure, resize, type Box, type Picture } from './pictures';

export interface Thing extends Box {
  /** Counted from left to right, row by row. */ readonly number: number;
  readonly width: number; readonly height: number; readonly color: string; readonly name: string;
  /** Smaller things on it, like the clasp of a bag. */ readonly parts: readonly Thing[];
  /** It alone, without its shadow; clear around it. */ readonly picture: Picture;
  /** Its own place once more: layers and what `measure` tells have a `box`, too. */ readonly box: Box;
}

/** The longer side of the picture that is searched. */
const EDGE = 1000;
/** A step of this much, of 255, over two pixels is an edge; more where the ground itself is rough. */
const LEAST_STEP = 11, MOST_STEP = 40;
/** Share of the picture a thing has at least, and of the thing a part of it. */
const LEAST_SHARE = 0.0006, LEAST_PART = 0.004;
const MOST_THINGS = 40, MOST_PARTS = 8;
/** An outline may be faint over about twice this many pixels; two things nearer than that to each other count as one. */
const FAINT = 4;

type Channels = readonly [Float64Array, Float64Array, Float64Array];
/** The light of the bare ground at any place, as three smooth surfaces. */
export interface Ground { at(x: number, y: number, channel: number): number; /** How far real ground lies from it, on average. */ readonly rough: number }

interface Found { readonly small: Picture; readonly scale: number; /** 0 ground, else the thing's number. */ readonly map: Uint8Array; readonly ground: Ground; readonly things: readonly Thing[] }

/** Patches of `open` that hang together, as numbers from 1; corners join only when `corners` says so. */
export function patches(open: Uint8Array, width: number, height: number, corners: boolean): { map: Int32Array; sizes: number[] } {
  const map = new Int32Array(open.length), queue = new Int32Array(open.length), sizes = [0];
  for (let start = 0; start < open.length; start += 1) {
    if (!open[start] || map[start]) continue;
    const label = sizes.length;
    let head = 0, tail = 1;
    queue[0] = start; map[start] = label;
    while (head < tail) {
      const at = queue[head]!, x = at % width, y = (at - x) / width;
      head += 1;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        if ((!corners && dx && dy) || x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
        const next = at + dy * width + dx;
        if (open[next] && !map[next]) { map[next] = label; queue[tail] = next; tail += 1; }
      }
    }
    sizes.push(tail);
  }
  return { map, sizes };
}

export const termsAt = (x: number, y: number): number[] => [1, x, y, x * x, x * y, y * y];
/** Least squares over six terms, by elimination. */
export function solve(rows: readonly (readonly number[])[], values: readonly number[]): Float64Array {
  const size = 6, m = Array.from({ length: size }, (_, i) => Float64Array.from({ length: size + 1 }, (__, j) => rows.reduce((sum, row, at) => sum + row[i]! * (j < size ? row[j]! : values[at]!), i === j ? 1e-6 : 0)));
  for (let i = 0; i < size; i += 1) {
    const best = m.slice(i).reduce((most, row, at) => (Math.abs(row[i]!) > Math.abs(m[most]![i]!) ? i + at : most), i);
    [m[i], m[best]] = [m[best]!, m[i]!];
    for (let row = 0; row < size; row += 1) if (row !== i) { const by = m[row]![i]! / m[i]![i]!; for (let j = i; j <= size; j += 1) m[row]![j]! -= by * m[i]![j]!; }
  }
  return Float64Array.from(m, (row, i) => row[size]! / row[i]!);
}

function groundOf({ data, height, width }: Picture, isGround: (at: number) => boolean): Ground {
  const places: number[] = [], step = Math.max(1, Math.round(Math.sqrt(width * height / 6000)));
  for (let y = step >> 1; y < height; y += step) for (let x = step >> 1; x < width; x += step) if (isGround(y * width + x)) places.push(y * width + x);
  if (places.length < 12) return { at: (_x, _y, channel) => data[channel]!, rough: Infinity };
  const terms = (at: number): number[] => termsAt(at % width / width, Math.floor(at / width) / height);
  let kept = places, rough = 0, fits: Channels | null = null;
  // A shadow is darker than the ground it lies on: what lies well under the surface goes, and the surface is laid again.
  for (let round = 0; round < 6; round += 1) {
    const rows = kept.map(terms);
    fits = [0, 1, 2].map((channel) => solve(rows, kept.map((at) => data[at * 4 + channel]!))) as unknown as Channels;
    const off = (at: number): number => { const row = terms(at); return fits!.reduce((sum, fit, channel) => sum + data[at * 4 + channel]! - row.reduce((all, term, i) => all + term * fit[i]!, 0), 0) / 3; };
    const offs = kept.map(off), usual = offs.map(Math.abs).sort((a, b) => a - b)[offs.length >> 1]!;
    rough = Math.sqrt(offs.reduce((sum, one) => sum + one * one, 0) / offs.length);
    const next = places.filter((at) => { const by = off(at); return by > -Math.max(2, usual * 2) && by < Math.max(6, usual * 5); });
    if (next.length < 12 || next.length === kept.length) break;
    kept = next;
  }
  return { rough, at: (x, y, channel) => { const row = termsAt(x, y), fit = fits![channel]!; let sum = 0; for (let i = 0; i < 6; i += 1) sum += row[i]! * fit[i]!; return sum; } };
}

/** Where a thing has the color of its own shadow, its outline is lost and the ground runs in through narrow gaps: what is no wider than those and does not look like the lit ground goes back to the thing. */
function closed(bare: Uint8Array, { data, height, width }: Picture, ground: Ground): Uint8Array {
  const GAP = 14, next = bare.slice(), isLit = (at: number): boolean => [0, 1, 2].every((channel) => Math.abs(data[at * 4 + channel]! - ground.at(at % width / width, Math.floor(at / width) / height, channel)) < 9);
  /** Runs of ground between two things along a line. */
  const fill = (count: number, start: (line: number) => number, stride: number, long: number): void => {
    for (let line = 0; line < count; line += 1) for (let index = 0, last = -1; index < long; index += 1) if (!bare[start(line) + index * stride]) {
      if (last >= 0 && index - last > 1 && index - last <= GAP * 2) for (let between = last + 1; between < index; between += 1) { const at = start(line) + between * stride; if (!isLit(at)) next[at] = 0; }
      last = index;
    }
  };
  fill(width, (x) => x, width, height);
  fill(height, (y) => y * width, 1, width);
  return next;
}

/** The hole of a handle shows the ground, often in shadow. A white label on a white ground looks the same: only what lies close to the outside of the thing is a hole. */
function withoutHoles(bare: Uint8Array, flats: Int32Array, sizes: readonly number[], main: number, { data, height, width }: Picture, ground: Ground): Uint8Array {
  const next = bare.slice(), { map, sizes: pixels } = patches(bare.map((one) => 1 - one), width, height, true), boxes = boxesOf(flats, sizes.length, width);
  sizes.forEach((size, flat) => {
    if (flat === 0 || flat === main || size < 60) return;
    const box = boxes[flat]!, sums = [0, 0, 0], lights = [0, 0, 0];
    let first = -1;
    for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { const at = y * width + x; if (flats[at] !== flat || bare[at]) continue; first = at; for (let channel = 0; channel < 3; channel += 1) { sums[channel]! += data[at * 4 + channel]!; lights[channel]! += ground.at(x / width, y / height, channel); } }
    const thing = first < 0 ? 0 : map[first]!, shares = sums.map((sum, channel) => sum / Math.max(1, lights[channel]!)), most = Math.max(...shares), least = Math.min(...shares);
    // A shadow takes the same share from all three colors.
    if (!thing || size > pixels[thing]! * 0.3 || least < 0.5 || most > 1.05 || most - least > 0.045) return;
    // Around a hole is the thing. Where only a line in the hole's own gray goes round, it is a pattern.
    const midX = (box.left + box.right) >> 1, midY = (box.top + box.bottom) >> 1, isWall = ([x, y]: readonly [number, number]): boolean => {
      const at = Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x)), off = [0, 1, 2].map((channel) => data[at * 4 + channel]! / Math.max(1, sums[channel]! / size));
      return map[at] === thing && (Math.max(...off) - Math.min(...off) > 0.06 || Math.max(...off) < 0.6);
    };
    if (([[box.left - 7, midY], [box.right + 6, midY], [midX, box.top - 7], [midX, box.bottom + 6]] as const).filter(isWall).length < 3) return;
    const reach = Math.max(6, Math.round(Math.sqrt(pixels[thing]!) * 0.14)), isOut = (x: number, y: number): boolean => x < 0 || y < 0 || x >= width || y >= height || map[y * width + x] !== thing;
    let isNear = false;
    for (let y = box.top; y < box.bottom && !isNear; y += 1) isNear = isOut(box.left - reach, y) || isOut(box.right - 1 + reach, y);
    for (let x = box.left; x < box.right && !isNear; x += 1) isNear = isOut(x, box.top - reach) || isOut(x, box.bottom - 1 + reach);
    if (isNear) for (let y = Math.max(0, box.top - 1); y < Math.min(height, box.bottom + 1); y += 1) for (let x = Math.max(0, box.left - 1); x < Math.min(width, box.right + 1); x += 1) {
      const at = y * width + x;
      if ([at, at - 1, at + 1, at - width, at + width].some((near) => flats[near] === flat)) next[at] = 1;
    }
  });
  return next;
}

/** Right under a thing its shadow is so sharp that it counts as an edge. Such a strip goes back to the ground, unless the thing itself has the color of a shadow. */
function peeled(bare: Uint8Array, { data, height, width }: Picture, ground: Ground): Uint8Array {
  const DEEP = 12, { map, sizes } = patches(bare.map((one) => 1 - one), width, height, true), like = new Uint8Array(bare.length), counts = sizes.map(() => 0);
  for (let at = 0; at < bare.length; at += 1) if (map[at]) {
    const shares = [0, 1, 2].map((channel) => data[at * 4 + channel]! / Math.max(1, ground.at(at % width / width, Math.floor(at / width) / height, channel))), most = Math.max(...shares), least = Math.min(...shares);
    if (least > 0.45 && most < 1.02 && most - least < 0.05) { like[at] = 1; counts[map[at]!]! += 1; }
  }
  let now = bare;
  for (let round = 0; round < DEEP; round += 1) {
    const next = now.slice();
    let isDone = true;
    for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
      const at = y * width + x, thing = map[at]!;
      if (now[at] || !like[at] || counts[thing]! > sizes[thing]! * 0.25 || !(now[at - 1] || now[at + 1] || now[at - width] || now[at + width])) continue;
      next[at] = 1; isDone = false;
    }
    now = next;
    if (isDone) break;
  }
  return now;
}

function search(picture: Picture): Found {
  checkedPicture(picture);
  const scale = Math.max(1, Math.max(picture.width, picture.height) / EDGE), small = scale > 1 ? resize(picture, { width: Math.round(picture.width / scale) }) : picture;
  const { data, height, width } = small, count = width * height, steps = new Uint8Array(count), step = (at: number, by: number): number => {
    let most = 0;
    for (let channel = 0; channel < 4; channel += 1) most = Math.max(most, Math.abs(data[(at + by) * 4 + channel]! - data[(at - by) * 4 + channel]!));
    return most;
  };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const at = y * width + x; steps[at] = Math.max(x > 0 && x < width - 1 ? step(at, 1) : 0, y > 0 && y < height - 1 ? step(at, width) : 0); }
  const rim: number[] = [], deep = Math.max(2, Math.round(Math.min(width, height) / 40));
  for (let at = 0; at < count; at += 3) { const x = at % width, y = (at - x) / width; if (x < deep || y < deep || x >= width - deep || y >= height - deep) rim.push(steps[at]!); }
  const least = Math.min(MOST_STEP, Math.max(LEAST_STEP, rim.sort((a, b) => a - b)[Math.floor(rim.length * 0.8)]! * 2.5));
  /** Edges are made wider, so that a faint piece of an outline, where a thing meets its own shadow, does not let the ground in. */
  const even = (wide: number): Uint8Array => {
    const flat = new Uint8Array(count).fill(1);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (steps[y * width + x]! > least) for (let ny = Math.max(0, y - wide); ny <= Math.min(height - 1, y + wide); ny += 1) flat.fill(0, ny * width + Math.max(0, x - wide), ny * width + Math.min(width, x + wide + 1));
    return flat;
  };
  const { map: flats, sizes } = patches(even(FAINT), width, height, false), near = even(1);
  // Then each even area grows back to the edges, by no more than they were widened.
  for (let round = 1, open = [...flats.keys()].filter((at) => near[at] && !flats[at]); round < FAINT && open.length; round += 1) {
    const grown = open.flatMap((at) => { const x = at % width, beside = [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width].find((one) => one >= 0 && one < count && flats[one]! > 0); return beside === undefined ? [] : [[at, flats[beside]!] as const]; });
    for (const [at, label] of grown) { flats[at] = label; sizes[label]! += 1; }
    open = open.filter((at) => !flats[at]);
  }
  const touching = new Int32Array(sizes.length), sums = sizes.map(() => [0, 0, 0]);
  for (let x = 0; x < width; x += 1) { touching[flats[x]!]! += 1; touching[flats[count - 1 - x]!]! += 1; }
  for (let y = 0; y < height; y += 1) { touching[flats[y * width]!]! += 1; touching[flats[y * width + width - 1]!]! += 1; }
  touching[0] = 0;
  for (let at = 0; at < count; at += 1) for (let channel = 0; channel < 3; channel += 1) sums[flats[at]!]![channel]! += data[at * 4 + channel]!;
  const main = touching.indexOf(Math.max(...touching)), ground = groundOf(small, (at) => flats[at] === main), places = sizes.map(() => [0, 0]);
  for (let at = 0; at < count; at += 1) { places[flats[at]!]![0]! += at % width / width; places[flats[at]!]![1]! += Math.floor(at / width) / height; }
  // Ground on the other side of a thing that reaches from edge to edge.
  const isGround = sizes.map((size, label) => label === main || (label > 0 && size > 12 && touching[label]! > 0 && [0, 1, 2].every((channel) => {
    const by = sums[label]![channel]! / size - ground.at(places[label]![0]! / size, places[label]![1]! / size, channel);
    return Math.abs(by) < 18;
  })));
  let bare: Uint8Array = Uint8Array.from(flats, (label) => (isGround[label] ? 1 : 0));
  // The widened edge goes back to the ground where it looks like the ground beside it.
  for (let round = 0; round < 2; round += 1) {
    const next = bare.slice();
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      if (bare[at]) continue;
      for (const by of [x > 0 ? -1 : 0, x < width - 1 ? 1 : 0, y > 0 ? -width : 0, y < height - 1 ? width : 0]) if (by && bare[at + by]) {
        let off = 0;
        for (let channel = 0; channel < 4; channel += 1) off = Math.max(off, Math.abs(data[at * 4 + channel]! - data[(at + by) * 4 + channel]!));
        if (off <= least / 2) { next[at] = 1; break; }
      }
    }
    bare = next;
  }

  // A shadow only darkens, and all colors alike: what is brighter than the lit ground, or has another color, is a thing even where its outline is lost.
  const sure = 12 + ground.rough * 3;
  if (ground.rough < 12) {
    const other = bare.map((isBare, at) => {
      if (!isBare) return 0;
      const lights = [0, 1, 2].map((channel) => ground.at(at % width / width, Math.floor(at / width) / height, channel)), offs = lights.map((light, channel) => data[at * 4 + channel]! - light), shares = lights.map((light, channel) => data[at * 4 + channel]! / Math.max(1, light));
      return Math.max(...offs) > sure || (Math.max(...shares) - Math.min(...shares) > 0.16 && Math.min(...offs) < -sure && Math.max(...shares) > 0.6) ? 1 : 0;
    }), { map, sizes: counts } = patches(other, width, height, true), boxes = boxesOf(map, counts.length, width);
    // Dark or bright corners of the photo itself are its light, and no things.
    const isLight = boxes.map(({ bottom, left, right, top }) => left === 0 || top === 0 || right === width || bottom === height);
    bare = bare.map((one, at) => (map[at] && !isLight[map[at]!] ? 0 : one));
  }
  bare = peeled(withoutHoles(closed(bare, small, ground), flats, sizes, main, small, ground), small, ground);
  // A speck of ground inside a thing is a light spot on it.
  const spots = patches(bare, width, height, false);
  bare = bare.map((one, at) => (one && spots.sizes[spots.map[at]!]! < 60 ? 0 : one));
  const { map: labels, sizes: pixels } = patches(bare.map((one) => 1 - one), width, height, true), boxes = boxesOf(labels, pixels.length, width);
  const chosen = pixels.map((_, label) => label).filter((label) => label > 0 && pixels[label]! >= count * LEAST_SHARE && Math.min(boxes[label]!.right - boxes[label]!.left, boxes[label]!.bottom - boxes[label]!.top) > 4)
    .sort((a, b) => pixels[b]! - pixels[a]!).slice(0, MOST_THINGS);
  const ordered = inReadingOrder(chosen.map((label) => ({ label, ...boxes[label]! }))), numbers = new Uint8Array(pixels.length), map = new Uint8Array(count);
  ordered.forEach(({ label }, index) => { numbers[label] = index + 1; });
  for (let at = 0; at < count; at += 1) map[at] = numbers[labels[at]!]!;
  const found: Found = { small, scale, map, ground, things: ordered.map(({ label, ...box }, index) => makeThing(picture, small, scale, (at) => labels[at] === label, box, index + 1, partsOf(picture, small, scale, labels, label, pixels[label]!, flats, box))) };
  return found;
}

const boxesOf = (labels: Int32Array, count: number, width: number): Box[] => {
  const boxes = Array.from({ length: count }, () => ({ left: Infinity, top: Infinity, right: 0, bottom: 0 }));
  for (let at = 0; at < labels.length; at += 1) if (labels[at]) { const box = boxes[labels[at]!]!, x = at % width, y = (at - x) / width; box.left = Math.min(box.left, x); box.top = Math.min(box.top, y); box.right = Math.max(box.right, x + 1); box.bottom = Math.max(box.bottom, y + 1); }
  return boxes;
};

/** Rows from top to bottom, each from left to right; things share a row when their heights overlap by half of the lower one. */
export function inReadingOrder<T extends Box>(boxes: readonly T[]): T[] {
  const rows: T[][] = [];
  for (const box of [...boxes].sort((a, b) => a.top + a.bottom - b.top - b.bottom)) {
    const row = rows.find((one) => one.some(({ bottom, top }) => Math.min(bottom, box.bottom) - Math.max(top, box.top) > Math.min(bottom - top, box.bottom - box.top) / 2));
    if (row) row.push(box); else rows.push([box]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.left - b.left));
}

function makeThing(picture: Picture, small: Picture, scale: number, isIn: (at: number) => boolean, box: Box, number: number, parts: readonly Thing[]): Thing {
  const { data, width } = small, sum = [0, 0, 0];
  let count = 0;
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) if (isIn(y * width + x)) { count += 1; for (let channel = 0; channel < 3; channel += 1) sum[channel]! += data[(y * width + x) * 4 + channel]!; }
  const color = colorText(sum.map((all) => all / Math.max(1, count))), at = {
    left: picture.left + Math.max(0, Math.floor(box.left * scale)), top: picture.top + Math.max(0, Math.floor(box.top * scale)),
    right: picture.left + Math.min(picture.width, Math.ceil(box.right * scale)), bottom: picture.top + Math.min(picture.height, Math.ceil(box.bottom * scale)),
  };
  const one = new Uint8ClampedArray([...sum.map((all) => all / Math.max(1, count)), 255]);
  let alone: Picture | null = null;
  const thing = { number, ...at, width: at.right - at.left, height: at.bottom - at.top, color, name: measure({ width: 1, height: 1, left: 0, top: 0, data: one }).name!, parts };
  return withAsked(thing, () => alone ??= takeOut(picture, small, scale, isIn, at));
}
/** Its picture, made only when it is asked for, and its box: no part of what a program prints of a thing. */
export function withAsked(thing: Omit<Thing, 'picture' | 'box'>, picture: () => Picture): Thing {
  const { bottom, left, right, top } = thing;
  return Object.defineProperties(thing, { picture: { enumerable: false, get: picture }, box: { enumerable: false, value: { left, top, right, bottom } } }) as Thing;
}

/** What lies on a thing and differs from it: patches inside its outline that are not its largest even area. */
function partsOf(picture: Picture, small: Picture, scale: number, labels: Int32Array, label: number, pixels: number, flats: Int32Array, box: Box): Thing[] {
  const { width } = small, across = box.right - box.left, down = box.bottom - box.top, sizes = new Map<number, number>();
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { const at = y * width + x; if (labels[at] === label && flats[at]) sizes.set(flats[at]!, (sizes.get(flats[at]!) ?? 0) + 1); }
  const [body] = [...sizes].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (body === undefined || sizes.get(body)! < pixels * 0.4) return [];
  // The outline itself is no part: only what lies deeper than its soft edge counts, and has an even area of its own.
  const RIM = 4, rest = new Uint8Array(across * down), isIn = (x: number, y: number): boolean => x >= box.left && y >= box.top && x < box.right && y < box.bottom && labels[y * width + x] === label;
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
    const at = (y + box.top) * width + x + box.left;
    if (labels[at] === label && flats[at] !== body && [[-RIM, 0], [RIM, 0], [0, -RIM], [0, RIM]].every(([dx, dy]) => isIn(x + box.left + dx!, y + box.top + dy!))) rest[y * across + x] = 1;
  }
  const { map, sizes: counts } = patches(rest, across, down, true), boxes = boxesOf(map, counts.length, across), even = counts.map(() => 0);
  map.forEach((index, at) => { if (index && flats[(Math.floor(at / across) + box.top) * width + at % across + box.left]) even[index]! += 1; });
  const chosen = counts.map((_, index) => index).filter((index) => index > 0 && counts[index]! >= Math.max(40, pixels * LEAST_PART) && counts[index]! < pixels * 0.5 && (boxes[index]!.right - boxes[index]!.left) * (boxes[index]!.bottom - boxes[index]!.top) < across * down * 0.7 && even[index]! > counts[index]! * 0.25 && Math.min(boxes[index]!.right - boxes[index]!.left, boxes[index]!.bottom - boxes[index]!.top) > 6);
  if (chosen.length > MOST_PARTS) return [];
  return inReadingOrder(chosen.map((index) => ({ index, ...boxes[index]! }))).map(({ index, ...own }, order) => makeThing(picture, small, scale,
    (at) => { const x = at % width - box.left, y = Math.floor(at / width) - box.top; return x >= 0 && y >= 0 && x < across && y < down && map[y * across + x] === index; },
    // One pixel of the widened edge on each side is not the part.
    { left: own.left + box.left + 1, top: own.top + box.top + 1, right: own.right + box.left - 1, bottom: own.bottom + box.top - 1 }, order + 1, []));
}

/** At full size. In the soft edge the ground's share is taken out of each pixel, so that no rim of the old ground comes along. */
function takeOut(picture: Picture, small: Picture, scale: number, isIn: (at: number) => boolean, box: Box): Picture {
  const out = cut(picture, box), reach = Math.ceil(scale * 1.5) + 1, stride = Math.max(1, Math.floor(reach / 3)), { data, height, width } = out;
  const inside = (x: number, y: number): boolean => {
    const sx = Math.floor((x + box.left - picture.left) / scale), sy = Math.floor((y + box.top - picture.top) / scale);
    return sx >= 0 && sy >= 0 && sx < small.width && sy < small.height && isIn(sy * small.width + sx);
  };
  const whole = cut(picture, { left: box.left - reach * 2, top: box.top - reach * 2, right: box.right + reach * 2, bottom: box.bottom + reach * 2 }), wide = whole.width, own = new Uint8Array(wide * whole.height), next = data.slice();
  for (let y = 0; y < whole.height; y += 1) for (let x = 0; x < wide; x += 1) own[y * wide + x] = inside(x - reach * 2, y - reach * 2) ? 1 : 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y + reach * 2) * wide + x + reach * 2, mine = own[at];
    let isEdge = false;
    for (let by = 1; by <= reach && !isEdge; by += 1) isEdge = own[at - by] !== mine || own[at + by] !== mine || own[at - by * wide] !== mine || own[at + by * wide] !== mine;
    const to = (y * width + x) * 4;
    if (!isEdge) { if (!mine) next.fill(0, to, to + 4); continue; }
    const thing = [0, 0, 0, 0], ground = [0, 0, 0, 0];
    for (let dy = -reach * 2; dy <= reach * 2; dy += stride) for (let dx = -reach * 2; dx <= reach * 2; dx += stride) {
      const near = at + dy * wide + dx, isOwn = own[near];
      // Only sure pixels: those whose neighbours toward the edge are on the same side.
      if ([-reach, reach].some((by) => (own[near + by] ?? isOwn) !== isOwn || (own[near + by * wide] ?? isOwn) !== isOwn) || !whole.data[near * 4 + 3]) continue;
      const sum = isOwn ? thing : ground;
      for (let channel = 0; channel < 3; channel += 1) sum[channel]! += whole.data[near * 4 + channel]!;
      sum[3]! += 1;
    }
    let share = mine ? 1 : 0;
    if (thing[3]! && ground[3]!) {
      let along = 0, long = 0;
      for (let channel = 0; channel < 3; channel += 1) { const way = thing[channel]! / thing[3]! - ground[channel]! / ground[3]!; along += (data[to + channel]! - ground[channel]! / ground[3]!) * way; long += way * way; }
      if (long > 300) share = Math.min(1, Math.max(0, along / long));
    }
    if (share < 0.04) { next.fill(0, to, to + 4); continue; }
    if (share < 0.96 && thing[3]!) for (let channel = 0; channel < 3; channel += 1) next[to + channel] = thing[channel]! / thing[3]!;
    next[to + 3] = Math.round((share < 0.96 ? share : 1) * data[to + 3]!);
  }
  return { ...out, data: next };
}

export const things = (picture: Picture): Thing[] => [...search(picture).things];

/** In a room or on a set table no even ground lies between the things, and what is found there are pieces of the scene. */
export function isScene(picture: Picture, all: readonly Thing[]): boolean {
  const right = picture.left + picture.width, bottom = picture.top + picture.height, near = Math.max(picture.width, picture.height) / 200;
  return all.some((one) => { const sides = [one.left - picture.left, one.top - picture.top, right - one.right, bottom - one.bottom].map((off) => off <= near); return (sides[0]! && sides[2]!) || (sides[1]! && sides[3]!) || (sides.filter(Boolean).length > 1 && one.width * one.height > picture.width * picture.height * 0.2); });
}
export function evenThings(picture: Picture): Thing[] {
  const all = things(picture);
  if (isScene(picture, all)) throw new Error('There is no even ground around the things on this photo, so they cannot be told apart by program. Look at it: save a part enlarged, resize(cut(picture, box), { width: 1000 }), and give the places yourself.');
  return all;
}

/**
 * The same things in another order on their own ground: each takes its shadow along, the gaps become even, and the ground stays as it was lit.
 * `order` are all or some of `things(picture)`; those not named stay where they are.
 */
export function arrange(picture: Picture, order: readonly Thing[]): Picture {
  const { ground, map, scale, small, things: found } = search(picture);
  const own = Array.isArray(order) ? order.map((one) => found.find(({ left, top }) => left === one?.left && top === one.top)) : [], missing = own.findIndex((one) => !one);
  if (own.length < 2 || missing >= 0 || new Set(own).size !== own.length) throw new Error(`arrange takes the picture and its things in their new order, at least two, each once: const all = things(picture); arrange(picture, [all[2], all[0], all[1]]).${missing >= 0 && own.length > 1 ? ` Number ${(missing + 1).toString()} is none of this picture's things.` : ''}`);
  if (ground.rough > 7) throw new Error('The ground of this photo is not even, so a thing that moves would leave a mark. Set the things side by side with row(…) on a plain ground, and say so.');
  const list = own as Thing[], places = [...list].sort((a, b) => a.left - b.left), isDown = Math.max(...list.map(({ left }) => left)) < Math.min(...list.map(({ right }) => right));
  if (isDown) places.sort((a, b) => a.top - b.top);
  const [low, high, size] = isDown ? ['top', 'bottom', 'height'] as const : ['left', 'right', 'width'] as const;
  if (places.some((place, index) => index > 0 && place[low] < places[index - 1]![high])) throw new Error('These things do not stand in one row or one column: arrange one row after the other.');
  const from = places[0]![low], gap = (places.at(-1)![high] - from - list.reduce((sum, one) => sum + one[size], 0)) / (list.length - 1);
  if (gap < 0) throw new Error('These things have no room between them to change places.');
  const { data, height, width } = picture, out = { ...picture, data: data.slice() }, light = (x: number, y: number, channel: number): number => ground.at(x / width, y / height, channel);
  /** Half the way to its neighbours, whatever they are, and as far as its shadow goes to the other sides. */
  const lands = list.map((one) => {
    const others = found.filter((other) => other !== one), room = (side: 'left' | 'right' | 'top' | 'bottom'): number => {
      const isAcross = side === 'left' || side === 'right', isBefore = side === 'left' || side === 'top', [a, b] = isAcross ? ['top', 'bottom'] as const : ['left', 'right'] as const;
      const back = isBefore ? (isAcross ? 'right' as const : 'bottom' as const) : (isAcross ? 'left' as const : 'top' as const), beside = others.filter((other) => other[a] < one[b] && other[b] > one[a] && (isBefore ? other[back] <= one[side] : other[back] >= one[side]));
      const edge = isBefore ? (isAcross ? picture.left : picture.top) : isAcross ? picture.left + width : picture.top + height, near = beside.map((other) => Math.abs(other[back] - one[side]) / 2);
      return Math.floor(Math.min(Math.abs(edge - one[side]), Math.max(one.width, one.height) * 0.6, ...near));
    };
    return { one, box: { left: one.left - room('left'), top: one.top - room('top'), right: one.right + room('right'), bottom: one.bottom + room('bottom') } };
  });
  const isThing = (x: number, y: number): boolean => (map[Math.min(small.height - 1, Math.floor(y / scale)) * small.width + Math.min(small.width - 1, Math.floor(x / scale))] ?? 0) > 0;
  /** Grain of real ground from the upper edge of the photo, turned round again and again, so that a place that became free is not smooth. */
  const strip = Math.max(1, Math.min(48, Math.floor(Math.min(...found.map(({ top }) => top - picture.top)) / 2)));
  const grain = (x: number, y: number, channel: number): number => { const turn = y % (2 * strip), row = turn < strip ? turn : 2 * strip - 1 - turn, by = data[(row * width + x) * 4 + channel]! - light(x, row, channel); return Math.abs(by) > 12 || isThing(x, row) ? 0 : by; };
  for (const { box } of lands) for (let y = box.top - picture.top; y < box.bottom - picture.top; y += 1) for (let x = box.left - picture.left; x < box.right - picture.left; x += 1) for (let channel = 0; channel < 3; channel += 1) out.data[(y * width + x) * 4 + channel] = light(x, y, channel) + grain(x, y, channel);
  let next = from;
  const laid = lands.map(({ box, one }) => { const by = Math.round(next) - one[low]; next += one[size] + gap; return { box, dx: isDown ? 0 : by, dy: isDown ? by : 0 }; });
  /** First what each thing does to the ground around it, faded out toward the border of its land; then the things, so that no neighbour's shadow lies on them. */
  for (const isTop of [false, true]) for (const { box, dx, dy } of laid) for (let y = box.top - picture.top; y < box.bottom - picture.top; y += 1) for (let x = box.left - picture.left; x < box.right - picture.left; x += 1) {
    const tx = x + dx, ty = y + dy;
    if (tx < 0 || ty < 0 || tx >= width || ty >= height || isThing(x, y) !== isTop) continue;
    const at = (y * width + x) * 4, to = (ty * width + tx) * 4, soft = Math.min(1, (Math.min(x + picture.left - box.left, box.right - 1 - x - picture.left, y + picture.top - box.top, box.bottom - 1 - y - picture.top) + 1) / 9);
    for (let channel = 0; channel < 3; channel += 1) out.data[to + channel] = isTop ? data[at + channel]! : out.data[to + channel]! + (data[at + channel]! - light(x, y, channel) - grain(x, y, channel)) * soft;
  }
  return out;
}

/** 3 by 5 dots for each digit, row by row: numbers are drawn where no font is at hand. */
const DOTS = [[7, 5, 5, 5, 7], [2, 6, 2, 2, 7], [7, 1, 7, 4, 7], [7, 1, 7, 1, 7], [5, 5, 7, 1, 1], [7, 4, 7, 1, 7], [7, 4, 7, 5, 7], [7, 1, 2, 2, 2], [7, 5, 7, 5, 7], [7, 5, 7, 1, 7]] as const;

/** A small picture with each thing's number in a black square beside it, for whoever has to say which one is meant. */
export function numbered(picture: Picture, all: readonly (Pick<Thing, 'left' | 'right' | 'top'> & { readonly number: number | string })[], by: number, DOT = 2): Picture {
  const out = { ...picture, data: picture.data.slice() }, high = 5 * DOT + 6;
  const dot = (x: number, y: number, value: number): void => { if (x >= 0 && y >= 0 && x < out.width && y < out.height) out.data.set([value, value, value, 255], (y * out.width + x) * 4); };
  for (const { left, number, right, top } of all) {
    const digits = [...number.toString()].map(Number), wide = digits.length * 4 * DOT - DOT + 6, x0 = Math.round(Math.min(out.width - wide, Math.max(0, (left + right) / 2 * by - wide / 2))), y0 = Math.round(Math.max(0, top * by - high - 3));
    for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) dot(x0 + x, y0 + y, 0);
    digits.forEach((digit, index) => { DOTS[digit]!.forEach((row, y) => { for (let x = 0; x < 3; x += 1) if (row & 4 >> x) for (let a = 0; a < DOT; a += 1) for (let b = 0; b < DOT; b += 1) dot(x0 + 3 + (index * 4 + x) * DOT + a, y0 + 3 + y * DOT + b, 255); }); });
  }
  return out;
}

/** The things in words: number, place, size, color; what lies on them after that. */
export const thingsInWords = (all: readonly Thing[]): string => all.map(({ color, height, left, name, number, parts, top, width }) =>
  `${number.toString()}: ${name} ${color}, ${left.toString()},${top.toString()} ${dimensionText(width, height, '')}${parts.length ? `; on it ${parts.map((part) => `${part.name} ${part.left.toString()},${part.top.toString()} ${dimensionText(part.width, part.height, '')}`).join(', ')}` : ''}`).join('\n');
