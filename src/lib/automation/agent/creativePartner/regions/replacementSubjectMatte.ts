import { labelComponents, squaredDistanceTransform } from '@/lib/marketplace/morphology';
import { fitBackdrop, LINEAR, type BackdropSurface } from './replacementBackdropSurface';
import { floorRows, markCastShadow, readFloorShadow } from './replacementFloorShadow';

// What a background replacement takes back from the shared subject matte. The matte also drives selections, recipes and
// saved Looks, so the correction lives here and not in the matte. Product lost is far worse than backdrop kept: what
// the colours do not settle stays product.

/** At this code and above a backdrop is clipped white, where white paper, paint and backdrop all read the same. */
const CLIPPED = 250;
/** Least and most a gap may differ from the backdrop, as a share of its light; between them the backdrop's own noise decides. */
const CLOSEST = 0.006, FURTHEST = 0.015;
/** Least share of the product an opening covers; a smaller patch is a name plate, a sticker or a glint. */
const LEAST_OPENING = 0.01;
/** An opening filling more of its box than this is a rectangle, the shape of labels, windows and screens. */
const RECTANGLE = 0.9;
/** The thickest part a cut-out's gap may have between it and the backdrop, as a share of the frame, and along how much of its rim. */
const THIN_WALL = 0.08, THIN_RIM = 0.3;
/** A neutral part passing more of the backdrop's light than this can be a glass wall. */
const GLASS_LIGHT = 0.18;
/** Least share of the backdrop's light at which floor counts as lit. */
const LIT = 0.85;

interface Matte { readonly width: number; readonly height: number; readonly rgba: Uint8Array; readonly alpha: Uint8Array; readonly span: number }

/** A 0/1 plane; a plain loop, because `Uint8Array.from` with a callback is several times slower on a full photo. */
function planeWhere(length: number, test: (i: number) => boolean): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) if (test(i)) out[i] = 1;
  return out;
}

const quantile = (sorted: readonly number[], share: number): number => sorted[Math.floor((sorted.length - 1) * share)]!;
const ascending = (values: number[]): number[] => values.sort((a, b) => a - b);

/** The largest difference in any channel between two pixels. */
const apart = (rgba: Uint8Array, i: number, j: number): number => Math.max(Math.abs(rgba[i * 4]! - rgba[j * 4]!),
  Math.abs(rgba[i * 4 + 1]! - rgba[j * 4 + 1]!), Math.abs(rgba[i * 4 + 2]! - rgba[j * 4 + 2]!));

/** Whether two colours are one surface in more or less light: every channel changes by nearly the same share. */
function sameTint(r: number, g: number, b: number, toR: number, toG: number, toB: number): boolean {
  const x = r / Math.max(1, toR), y = g / Math.max(1, toG), z = b / Math.max(1, toB);
  const least = Math.min(x, y, z), most = Math.max(x, y, z);
  // Two levels of noise weigh more on a dark backdrop.
  return least >= 0.82 && most <= 1.15 && most - least <= 0.045 + 3 / Math.max(20, Math.min(toR, toG, toB));
}

interface Patch { readonly id: number; readonly box: Readonly<{ x: number; y: number; width: number; height: number }>; readonly pixels: number }

/**
 * Patches of the matte near the backdrop's colour, with clearly different product all round. The surface only seeds a
 * patch; it grows by its own colour, because one side of a gap may lie in the product's shadow.
 */
function backdropPatches(matte: Matte, backdrop: BackdropSurface, left: number, top: number): Readonly<{ patches: readonly Patch[]; labels: Int32Array }> | null {
  const { width, height, rgba, alpha } = matte;
  let product = 0;
  const like = planeWhere(alpha.length, i => {
    if (alpha[i]! < 128) return false;
    product += 1;
    const x = i % width, y = (i - x) / width;
    let least = 9, most = 0;
    for (let c = 0; c < 3; c += 1) { const share = LINEAR[rgba[i * 4 + c]!]! / backdrop.at(left + x, top + y, c); if (share < least) least = share; if (share > most) most = share; }
    return least >= 0.8 && most <= 1.25 && most - least <= 0.12;
  });
  const least = product * LEAST_OPENING;
  const seeds = labelComponents(like, width, height, 4), labels = new Int32Array(alpha.length), patches: Patch[] = [];
  for (const seed of seeds.components.filter(({ pixels }) => pixels >= least / 2).sort((m, n) => n.pixels - m.pixels)) {
    const id = patches.length + 1, queue: number[] = [];
    let r = 0, g = 0, b = 0;
    for (let y = seed.box.y; y < seed.box.y + seed.box.height; y += 1) for (let x = seed.box.x; x < seed.box.x + seed.box.width; x += 1) {
      const i = y * width + x;
      if (seeds.labels[i] !== seed.id || labels[i]) continue;
      labels[i] = id; queue.push(i);
      r += rgba[i * 4]!; g += rgba[i * 4 + 1]!; b += rgba[i * 4 + 2]!;
    }
    if (queue.length < least / 2) { for (const i of queue) labels[i] = 0; continue; }
    r /= queue.length; g /= queue.length; b /= queue.length;
    let x0 = width, x1 = 0, y0 = height, y1 = 0;
    for (let n = 0; n < queue.length; n += 1) {
      const i = queue[n]!, x = i % width, y = (i - x) / width;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const j of [x > 0 ? i - 1 : i, x < width - 1 ? i + 1 : i, i - width, i + width]) {
        if (j < 0 || j >= labels.length || labels[j] || alpha[j]! < 128 || !sameTint(rgba[j * 4]!, rgba[j * 4 + 1]!, rgba[j * 4 + 2]!, r, g, b)) continue;
        labels[j] = id; queue.push(j);
      }
    }
    // Noise leaves single pixels out, and each would count as rim.
    for (let y = Math.max(1, y0); y <= Math.min(height - 2, y1); y += 1) for (let x = Math.max(1, x0); x <= Math.min(width - 2, x1); x += 1) {
      const i = y * width + x;
      if (labels[i] || alpha[i]! < 128) continue;
      if ((labels[i - 1] === id ? 1 : 0) + (labels[i + 1] === id ? 1 : 0) + (labels[i - width] === id ? 1 : 0) + (labels[i + width] === id ? 1 : 0) >= 3) { labels[i] = id; queue.push(i); }
    }
    patches.push({ id, box: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }, pixels: queue.length });
  }
  const kept = patches.filter(({ id, box, pixels }) => {
    if (pixels < least || box.x < 6 || box.y < 6 || box.x + box.width > width - 6 || box.y + box.height > height - 6) return false;
    let rim = 0, clear = 0, open = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      for (const d of [-1, 1, -width, width]) {
        if (labels[i + d] === id) continue;
        rim += 1;
        // Counted on the way out, so a wire two pixels thick is seen before the backdrop beyond it.
        let edge = false, out = 1;
        for (; out <= 5 && !edge && alpha[i + d * out]! >= 128; out += 1) edge = apart(rgba, i, i + d * out) >= 30;
        if (edge) clear += 1;
        else if (out <= 5) open += 1;
      }
    }
    return open <= rim * 0.1 && clear >= rim * 0.75 && !hasPrint(labels, id, box, pixels, width);
  });
  return kept.length ? { patches: kept, labels } : null;
}

/** Whether marks of another colour lie loose inside a patch: lettering on a label, the hands of a clock. Nothing floats in a gap. */
function hasPrint(labels: Int32Array, id: number, box: Readonly<{ x: number; y: number; width: number; height: number }>, pixels: number, width: number): boolean {
  const w = box.width + 2, h = box.height + 2, reached = new Uint8Array(w * h), queue = [0];
  reached[0] = 1;
  let outside = 0;
  while (queue.length) {
    const i = queue.pop()!, x = i % w, y = (i - x) / w;
    outside += 1;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || reached[ny * w + nx]) continue;
      if (nx > 0 && ny > 0 && nx < w - 1 && ny < h - 1 && labels[(box.y + ny - 1) * width + box.x + nx - 1] === id) continue;
      reached[ny * w + nx] = 1; queue.push(ny * w + nx);
    }
  }
  return w * h - outside - pixels > pixels * 0.01;
}

/** Whether a patch is the backdrop itself: the fitted surface, carried on behind the product, has its colour within the backdrop's noise. */
function isBackdrop({ width, height, rgba }: Matte, labels: Int32Array, { id, box }: Patch, backdrop: BackdropSurface, left: number, top: number): boolean {
  const off: number[] = [], tint: number[] = [], level: number[] = [], pitch = Math.max(2, Math.round(Math.sqrt(box.width * box.height) / 40));
  for (let y = Math.max(box.y, 2); y < Math.min(box.y + box.height, height - 2); y += pitch) for (let x = Math.max(box.x, 2); x < Math.min(box.x + box.width, width - 2); x += pitch) {
    const i = y * width + x, log = [0, 0, 0];
    if ([i, i - 4, i + 4, i - 4 * width, i + 4 * width].some(j => labels[j] !== id)) continue;
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) sum += LINEAR[rgba[(i + dy * width + dx) * 4 + c]!]!;
      log[c] = Math.log(Math.max(1e-4, sum / 25) / backdrop.at(left + x, top + y, c));
    }
    off.push((log[0]! + log[1]! + log[2]!) / 3); tint.push(Math.max(...log) - Math.min(...log));
    level.push(Math.min(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!));
  }
  if (off.length < 12 || quantile(ascending(level), 0.5) >= CLIPPED) return false;
  return Math.abs(quantile(ascending(off), 0.5)) <= Math.min(FURTHEST, Math.max(CLOSEST, backdrop.noise * 1.25)) && quantile(ascending(tint), 0.5) <= 0.025;
}

/**
 * Marks the gaps that show the backdrop. A blank label, a pale panel and a toy's ear are also patches near the
 * backdrop's colour ringed by product, so a gap needs the colour itself. Shapes that only an equal colour would open
 * stay: a rectangle, the middle of an even rim, and what thin clear walls enclose. `thinOnly` also keeps a gap that no
 * thin part of the product sets apart from the backdrop: on a mug's body it is printing in the backdrop's own colour.
 */
function markOpenings(matte: Matte, backdrop: BackdropSurface, left: number, top: number, released: Uint8Array, thinOnly: boolean): void {
  const { width, height, rgba, alpha } = matte;
  const found = backdropPatches(matte, backdrop, left, top);
  if (!found) return;
  const { labels } = found, patches = found.patches.filter(patch => patch.pixels <= patch.box.width * patch.box.height * RECTANGLE && isBackdrop(matte, labels, patch, backdrop, left, top));
  if (!patches.length) return;
  const distance = squaredDistanceTransform(planeWhere(alpha.length, i => alpha[i]! < 128), width, height);
  let toOpen = distance;
  let product = 0;
  for (let i = 0; i < alpha.length; i += 1) if (alpha[i]! >= 128) product += 1;
  const waiting: Patch[] = [];
  const isOpen = ({ id, box, pixels }: Patch): boolean => {
    const depths: number[] = [];
    let walls = 0, clear = 0, near = 0;
    const thin = Math.min(matte.span * THIN_WALL, Math.sqrt(pixels) * 0.8) ** 2;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      const d = [-1, 1, -width, width].find(step => labels[i + step] !== id);
      if (d === undefined) continue;
      depths.push(Math.sqrt(distance[i]!));
      if (toOpen[i]! <= thin) near += 1;
      const wall = i + d * 4, shares = [0, 1, 2].map(c => LINEAR[rgba[wall * 4 + c]!]! / backdrop.at(left + x, top + y, c));
      walls += 1;
      if (Math.min(...shares) > GLASS_LIGHT && Math.max(...shares) - Math.min(...shares) < 0.15) clear += 1;
    }
    const part = quantile(ascending(depths), 0.1);
    if (depths.filter(depth => depth <= 1.5 * part + 2).length > depths.length * 0.8) return false;
    if (clear > walls * 0.5 && pixels > product * 0.2 && part < Math.sqrt(pixels) * 0.1) return false;
    if (!thinOnly || near >= depths.length * THIN_RIM) return true;
    waiting.push({ id, box, pixels });
    return false;
  };
  const release = ({ id, box }: Patch): void => {
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) if (labels[y * width + x] === id) released[y * width + x] = 1;
  };
  // A slot between two others is set apart only once those are open, so what stayed is asked again after each round.
  for (let asked = patches; asked.length;) {
    waiting.length = 0;
    const open = asked.filter(isOpen);
    open.forEach(release);
    if (!open.length || !waiting.length) return;
    asked = waiting.slice();
    toOpen = squaredDistanceTransform(planeWhere(alpha.length, i => alpha[i]! < 128 || released[i] === 1), width, height);
  }
}

/** The area outside the matte that reaches the frame. Small holes the matte left inside a pale product border on product. */
function outsideOf({ width, height, alpha }: Matte): Uint8Array {
  const { components, labels } = labelComponents(planeWhere(alpha.length, i => alpha[i]! < 128), width, height, 4);
  const reaching = new Set(components.filter(({ box }) => box.x === 0 || box.y === 0 || box.x + box.width === width || box.y + box.height === height).map(({ id }) => id));
  return planeWhere(labels.length, i => reaching.has(labels[i]!));
}

/**
 * Marks the lit backdrop the matte holds along its outline, a few pixels at most. It counts only where it equals the
 * backdrop outside and the product right behind it clearly does not. Shaded floor proves nothing: a dark sole is as dark.
 */
function markFringe(matte: Matte, backdrop: BackdropSurface, left: number, top: number, released: Uint8Array): void {
  const { width, height, rgba, alpha } = matte;
  const outside = outsideOf(matte);
  const deepest = Math.max(3, Math.round(matte.span / 170)), margin = deepest + 5;
  for (let y = margin; y < height - margin; y += 1) for (let x = margin; x < width - margin; x += 1) {
    const i = y * width + x;
    if (!outside[i]) continue;
    for (const d of [-1, 1, -width, width]) {
      if (alpha[i + d]! < 128 || alpha[i - d * 3]! >= 128) continue;
      const back = i - d * 3, bx = back % width;
      if ([0, 1, 2].some(c => LINEAR[rgba[back * 4 + c]!]! < LIT * backdrop.at(left + bx, top + (back - bx) / width, c))) continue;
      let deep = 0;
      while (deep <= deepest && apart(rgba, back, i + d * (deep + 1)) <= 14) deep += 1;
      // Deeper than a matte's fringe, it is the product's own pale lip.
      if (deep === 0 || deep > deepest || apart(rgba, back, i + d * (deep + 3)) < 40) continue;
      for (let n = 1; n <= deep; n += 1) if (alpha[i + d * n]! >= 128) released[i + d * n] = 1;
    }
  }
}

/** {@link findBackdropInMatte} on the part of the photo around the product. */
function correct(whole: Matte, backdrop: BackdropSurface, floorTop: number | null, left: number, top: number, thinOnly: boolean): Readonly<{ most: Uint8Array; lifted: Uint8Array }> | null {
  const { width, height, rgba, alpha } = whole;
  const released = new Uint8Array(alpha.length);
  if (floorTop !== null) markCastShadow(whole, backdrop, floorTop, left, top, released);
  // Gaps are looked for without that shadow: a handle stands free of the body only once the floor beside it is clear.
  const matte: Matte = released.includes(1) ? { ...whole, alpha: alpha.map((value, i) => released[i] ? 0 : value) } : whole;
  const openings = new Uint8Array(alpha.length);
  markOpenings(matte, backdrop, left, top, openings, thinOnly);
  for (let i = 0; i < openings.length; i += 1) if (openings[i]) released[i] = 1;
  markFringe(matte, backdrop, left, top, released);
  if (!released.includes(1)) return null;
  const most = new Uint8Array(alpha.length).fill(255);
  for (let y = 4; y < height - 4; y += 1) for (let x = 4; x < width - 4; x += 1) {
    const i = y * width + x;
    if (released[i]) { most[i] = 0; continue; }
    if (alpha[i]! < 128) continue;
    let share = 1;
    for (const d of [-1, 1, -width, width]) {
      // The outline pixel beside a released one mixes both colours; its share of product is read from the two sides.
      const reach = released[i + d] ? 1 : released[i + d * 2] && !released[i - d] ? 2 : 0;
      if (!reach) continue;
      const out = (i + d * (reach + 1)) * 4, into = (i - d * 3) * 4;
      let along = 0, length = 0;
      for (let c = 0; c < 3; c += 1) {
        const span = rgba[into + c]! - rgba[out + c]!;
        along += span * (rgba[i * 4 + c]! - rgba[out + c]!); length += span * span;
      }
      if (length >= 1600) share = Math.min(share, Math.max(0, along / length));
    }
    if (share < 0.9) most[i] = Math.round(share * 255);
  }
  // The matte as the shadow is read round it. A gap stays held, so it gets the new background clean.
  const lifted = alpha.slice();
  for (let i = 0; i < lifted.length; i += 1) if (!openings[i]) lifted[i] = Math.min(lifted[i]!, most[i]!);
  return { most, lifted };
}

/**
 * What a background replacement takes back from the matte, on the matte's grid. `most` is the most of each pixel it may
 * keep as product: 0 where the matte covers backdrop, a share along the new edge, 255 elsewhere; null when the matte
 * covers none. `shadow` is the light the product takes
 * from its floor, or null where it throws none. Null as a whole where the backdrop is not one smooth surface.
 * `thinOnly` is for a cut-out; see {@link markOpenings}.
 */
export function findBackdropInMatte(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array, thinOnly = false):
  Readonly<{ most: Uint8Array | null; shadow: Uint8Array | null }> | null {
  if (width < 16 || height < 16 || rgba.length !== width * height * 4 || alpha.length !== width * height) return null;
  // Nothing far from the product matters, and the search costs by the pixel.
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (alpha[y * width + x]! > 0) {
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    bottom = y;
  }
  if (bottom < 0) return null;
  const span = Math.min(width, height), around = Math.max(24, Math.round(span / 24));
  left = Math.max(0, left - around); top = Math.max(0, top - around);
  const w = Math.min(width, right + 1 + around) - left, h = Math.min(height, bottom + 1 + around) - top;
  if (w < 16 || h < 16) return null;
  const part = { rgba: new Uint8Array(w * h * 4), alpha: new Uint8Array(w * h) };
  for (let y = 0; y < h; y += 1) {
    const from = (top + y) * width + left;
    part.rgba.set(rgba.subarray(from * 4, (from + w) * 4), y * w * 4);
    part.alpha.set(alpha.subarray(from, from + w), y * w);
  }
  const backdrop = fitBackdrop(width, height, rgba, alpha);
  if (!backdrop) return null;
  const floorTop = floorRows(width, height, alpha), found = correct({ width: w, height: h, span, ...part }, backdrop, floorTop, left, top, thinOnly);
  const whole = (plane: Uint8Array, into: Uint8Array): Uint8Array => {
    for (let y = 0; y < h; y += 1) into.set(plane.subarray(y * w, (y + 1) * w), (top + y) * width + left);
    return into;
  };
  const lifted = found ? whole(found.lifted, alpha.slice()) : alpha;
  const shadow = floorTop === null ? null : readFloorShadow(width, height, rgba, lifted, backdrop, floorTop);
  return { most: found && whole(found.most, new Uint8Array(alpha.length).fill(255)), shadow };
}

/** Most steps out from a released pixel that the matte's soft rim is followed. */
const RIM_STEPS = 6;

/**
 * What a cut-out gives back to the backdrop: {@link findBackdropInMatte}'s `most`, or null when the matte holds none. A
 * replacement lays its new background over the matte's soft rim; a cut-out would show it as a pale line standing clear
 * of the product, so the rim outside a released band goes too, where it has the released pixels' own colour.
 */
export function findCutoutRelease(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array): Uint8Array | null {
  const most = findBackdropInMatte(width, height, rgba, alpha, true)?.most;
  if (!most) return null;
  let front: number[] = [];
  for (let i = 0; i < most.length; i += 1) if (most[i] === 0 && alpha[i]! > 0) front.push(i);
  for (let step = 0; step < RIM_STEPS && front.length; step += 1) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % width;
      for (const j of [x > 0 ? i - 1 : i, x < width - 1 ? i + 1 : i, i - width, i + width]) {
        if (j < 0 || j >= most.length || most[j] === 0 || alpha[j] === 0 || alpha[j]! >= 128 || apart(rgba, i, j) > 14) continue;
        most[j] = 0; next.push(j);
      }
    }
    front = next;
  }
  return most;
}

/** Lowers a full-size `alpha` in place to its {@link findCutoutRelease}. Returns whether any pixel changed. */
export function releaseBackdropInMatte(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array): boolean {
  const most = findCutoutRelease(width, height, rgba, alpha);
  if (!most) return false;
  let changed = false;
  for (let i = 0; i < alpha.length; i += 1) {
    if (most[i]! < alpha[i]!) { alpha[i] = most[i]!; changed = true; }
  }
  return changed;
}
