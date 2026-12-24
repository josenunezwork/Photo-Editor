import { dilate, labelComponents, squaredDistanceTransform } from '@/lib/marketplace/morphology';
import { LEAST_GAP, openGaps, toLitBackdropGrid } from '@/lib/marketplace/litBackdropCutout';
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
/** A neutral part passing more of the backdrop's light than this can be a glass wall. */
const GLASS_LIGHT = 0.18;
/** Least share of the backdrop's light at which floor counts as lit, and the most: a pale edge that shines is brighter still. */
const LIT = 0.85, SHINES = 1.06;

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
function backdropPatches(matte: Matte, backdrop: BackdropSurface, left: number, top: number, minPixels?: number): Readonly<{ patches: readonly Patch[]; labels: Int32Array }> | null {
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
  const least = minPixels ?? product * LEAST_OPENING;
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
 * Marks the gaps that show the backdrop for background replacement. A blank label, a pale panel and a toy's ear are
 * also patches near the backdrop's colour ringed by product, so a gap needs the colour itself. Shapes that only an equal
 * colour would open stay: a rectangle, the middle of an even rim, and what thin clear walls enclose.
 */
function markOpenings(matte: Matte, backdrop: BackdropSurface, left: number, top: number, released: Uint8Array): void {
  const { width, height, rgba, alpha } = matte;
  const found = backdropPatches(matte, backdrop, left, top);
  if (!found) return;
  const { labels } = found, patches = found.patches.filter(patch => patch.pixels <= patch.box.width * patch.box.height * RECTANGLE && isBackdrop(matte, labels, patch, backdrop, left, top));
  if (!patches.length) return;
  const distance = squaredDistanceTransform(planeWhere(alpha.length, i => alpha[i]! < 128), width, height);
  let product = 0;
  for (let i = 0; i < alpha.length; i += 1) if (alpha[i]! >= 128) product += 1;
  for (const { id, box, pixels } of patches) {
    const depths: number[] = [];
    let walls = 0, clear = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
      const i = y * width + x;
      if (labels[i] !== id) continue;
      const d = [-1, 1, -width, width].find(step => labels[i + step] !== id);
      if (d === undefined) continue;
      depths.push(Math.sqrt(distance[i]!));
      const wall = i + d * 4, shares = [0, 1, 2].map(c => LINEAR[rgba[wall * 4 + c]!]! / backdrop.at(left + x, top + y, c));
      walls += 1;
      if (Math.min(...shares) > GLASS_LIGHT && Math.max(...shares) - Math.min(...shares) < 0.15) clear += 1;
    }
    const part = quantile(ascending(depths), 0.1);
    if (depths.filter(depth => depth <= 1.5 * part + 2).length > depths.length * 0.8) continue;
    if (clear > walls * 0.5 && pixels > product * 0.2 && part < Math.sqrt(pixels) * 0.1) continue;
    for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) if (labels[y * width + x] === id) released[y * width + x] = 1;
  }
}

/** The area outside the matte that reaches the frame. Small holes the matte left inside a pale product border on product. */
function outsideOf({ width, height, alpha }: Matte): Uint8Array {
  const { components, labels } = labelComponents(planeWhere(alpha.length, i => alpha[i]! < 128), width, height, 4);
  const reaching = new Set(components.filter(({ box }) => box.x === 0 || box.y === 0 || box.x + box.width === width || box.y + box.height === height).map(({ id }) => id));
  return planeWhere(labels.length, i => reaching.has(labels[i]!));
}

/** How far behind the fringe the product must stand out, and how far on its own colour is looked for. */
const EDGE_REACH = 3, SETTLED = 12;
/** Least share of the step from backdrop to the product's own colour that a clean edge has made within `EDGE_REACH`. */
const CLEAN_EDGE = 0.6;
/** The photo's shorter side over the thinnest fringe anyone sees: one pixel in a catalogue photo, two or three in a large one. */
const THINNEST_SEEN = 1500;

/**
 * Marks the lit backdrop the matte holds along its outline, a few pixels at most. It counts only where it equals the
 * backdrop outside and the product right behind it clearly does not. Shaded floor proves nothing: a dark sole is as dark.
 *
 * Each place along the outline is judged alone, so an edge that blurs over more pixels than `EDGE_REACH` passes here and
 * fails beside it, and comes out chewed. A longer reach is worse: the cut then follows the noise in the blur. With
 * `allOrNothing` an outline that is mostly such edge stays whole, as does one whose fringe is mostly too thin to see.
 */
function markFringe(matte: Matte, backdrop: BackdropSurface, left: number, top: number, released: Uint8Array, allOrNothing = false): void {
  const { width, height, rgba, alpha } = matte;
  const outside = outsideOf(matte);
  const deepest = Math.max(3, Math.round(matte.span / 170)), margin = deepest + 5;
  const thinnest = Math.max(1, Math.round(matte.span / THINNEST_SEEN));
  // Three numbers for each finished place: where it is, which way is in, how deep the backdrop goes.
  const finished: number[] = [];
  let blurred = 0, unseen = 0;
  for (let y = margin; y < height - margin; y += 1) for (let x = margin; x < width - margin; x += 1) {
    const i = y * width + x;
    if (!outside[i]) continue;
    for (const d of [-1, 1, -width, width]) {
      if (alpha[i + d]! < 128 || alpha[i - d * 3]! >= 128) continue;
      const back = i - d * 3, bx = back % width;
      const light = [0, 1, 2].map(c => backdrop.at(left + bx, top + (back - bx) / width, c));
      const shines = (j: number): boolean => light.some((value, c) => LINEAR[rgba[j * 4 + c]!]! > SHINES * value);
      if (light.some((value, c) => LINEAR[rgba[back * 4 + c]!]! < LIT * value) || shines(back)) continue;
      let deep = 0, pale = false;
      while (deep <= deepest && apart(rgba, back, i + d * (deep + 1)) <= 14) { deep += 1; pale ||= shines(i + d * deep); }
      const step = apart(rgba, back, i + d * (deep + EDGE_REACH));
      // Deeper than a matte's fringe, it is the product's own pale lip.
      if (pale || deep === 0 || deep > deepest || step < 40) continue;
      finished.push(i, d, deep);
      if (!allOrNothing) continue;
      let whole = step;
      for (let n = EDGE_REACH + 1; n <= SETTLED; n += 1) whole = Math.max(whole, apart(rgba, back, i + d * (deep + n)));
      if (step < CLEAN_EDGE * whole) blurred += 1;
      if (deep < thinnest) unseen += 1;
    }
  }
  const places = finished.length / 3;
  if (Math.max(blurred, unseen) > places / 2) return;
  for (let k = 0; k < finished.length; k += 3) {
    const i = finished[k]!, d = finished[k + 1]!;
    for (let n = 1; n <= finished[k + 2]!; n += 1) if (alpha[i + d * n]! >= 128) released[i + d * n] = 1;
  }
}

/** The cropped product window around `alpha > 0`, or null when empty or too small. */
function productWindow(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array): Readonly<{ left: number; top: number; matte: Matte }> | null {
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
  const partRgba = new Uint8Array(w * h * 4), partAlpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const from = (top + y) * width + left;
    partRgba.set(rgba.subarray(from * 4, (from + w) * 4), y * w * 4);
    partAlpha.set(alpha.subarray(from, from + w), y * w);
  }
  return { left, top, matte: { width: w, height: h, span, rgba: partRgba, alpha: partAlpha } };
}

/**
 * Shares out the edge pixel beside `released` and builds `most` and `lifted` on the cropped window. `betweenParts` is for
 * a cut-out: in the narrow gap between two letters the pixel past the released one is the next letter, not backdrop.
 */
function finalizeRelease(whole: Matte, released: Uint8Array, openings: Uint8Array, betweenParts = false): Readonly<{ most: Uint8Array; lifted: Uint8Array }> | null {
  if (!released.includes(1)) return null;
  const { width, height, rgba, alpha } = whole;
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
      const past = i + d * (reach + 1), clear = !betweenParts || released[past] === 1 || alpha[past]! < 128;
      const out = (clear ? past : i + d * reach) * 4, into = (i - d * 3) * 4;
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

/** {@link findBackdropInMatte} on the part of the photo around the product. */
function correct(whole: Matte, backdrop: BackdropSurface, floorTop: number | null, left: number, top: number): Readonly<{ most: Uint8Array; lifted: Uint8Array }> | null {
  const { alpha } = whole;
  const released = new Uint8Array(alpha.length);
  if (floorTop !== null) markCastShadow(whole, backdrop, floorTop, left, top, released);
  // Gaps are looked for without that shadow: a handle stands free of the body only once the floor beside it is clear.
  const matte: Matte = released.includes(1) ? { ...whole, alpha: alpha.map((value, i) => released[i] ? 0 : value) } : whole;
  const openings = new Uint8Array(alpha.length);
  markOpenings(matte, backdrop, left, top, openings);
  for (let i = 0; i < openings.length; i += 1) if (openings[i]) released[i] = 1;
  markFringe(matte, backdrop, left, top, released);
  return finalizeRelease(whole, released, openings);
}

/**
 * What a background replacement takes back from the matte, on the matte's grid. `most` is the most of each pixel it may
 * keep as product: 0 where the matte covers backdrop, a share along the new edge, 255 elsewhere; null when the matte
 * covers none. `shadow` is the light the product takes
 * from its floor, or null where it throws none. Null as a whole where the backdrop is not one smooth surface.
 */
export function findBackdropInMatte(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array):
  Readonly<{ most: Uint8Array | null; shadow: Uint8Array | null }> | null {
  if (width < 16 || height < 16 || rgba.length !== width * height * 4 || alpha.length !== width * height) return null;
  const win = productWindow(width, height, rgba, alpha);
  if (!win) return null;
  const backdrop = fitBackdrop(width, height, rgba, alpha);
  if (!backdrop) return null;
  const { left, top, matte } = win, { width: w, height: h } = matte;
  const floorTop = floorRows(width, height, alpha), found = correct(matte, backdrop, floorTop, left, top);
  const whole = (plane: Uint8Array, into: Uint8Array): Uint8Array => {
    for (let y = 0; y < h; y += 1) into.set(plane.subarray(y * w, (y + 1) * w), (top + y) * width + left);
    return into;
  };
  const lifted = found ? whole(found.lifted, alpha.slice()) : alpha;
  const shadow = floorTop === null ? null : readFloorShadow(width, height, rgba, lifted, backdrop, floorTop);
  return { most: found && whole(found.most, new Uint8Array(alpha.length).fill(255)), shadow };
}

/** Which enclosed areas of a cut-out are real openings, decided once on `litBackdropCutout`'s fixed 512-px grid. */
export interface CutoutOpeningPlan {
  readonly width: number;
  readonly height: number;
  /** 1 where `openGaps` admitted an opening on the fixed grid; null when none (or when `litBackdropCutout` kept all enclosed areas). */
  readonly opened: Uint8Array | null;
}

export const NO_CUTOUT_OPENINGS: CutoutOpeningPlan = Object.freeze({ width: 0, height: 0, opened: null });

function cutoutOpeningsOnGrid(
  w: number,
  h: number,
  grid: ReturnType<typeof toLitBackdropGrid>,
  gridAlpha: Uint8Array,
  cleanPart: Matte,
  backdrop: BackdropSurface,
  left: number,
  top: number,
  shadow: Uint8Array,
): CutoutOpeningPlan {
  const n = w * h, { width: pw, height: ph } = cleanPart;
  const found = backdropPatches(cleanPart, backdrop, left, top, n * LEAST_GAP);
  if (!found) return NO_CUTOUT_OPENINGS;
  const { labels } = found;
  const provenIds = new Set(found.patches.filter(patch => isBackdrop(cleanPart, labels, patch, backdrop, left, top)).map(patch => patch.id));
  if (!provenIds.size) return NO_CUTOUT_OPENINGS;
  const product = planeWhere(n, i => gridAlpha[i]! >= 128);
  for (let y = 0; y < ph; y += 1) for (let x = 0; x < pw; x += 1) if (shadow[y * pw + x]) product[(top + y) * w + left + x] = 0;
  const wall = product.slice();
  for (let y = 0; y < ph; y += 1) for (let x = 0; x < pw; x += 1) if (provenIds.has(labels[y * pw + x]!)) wall[(top + y) * w + left + x] = 0;
  const opened = openGaps(grid, wall, product);
  return opened.includes(1) ? { width: w, height: h, opened } : NO_CUTOUT_OPENINGS;
}

/**
 * Decides once, on `litBackdropCutout`'s fixed 512-px grid, which enclosed areas inside a cut-out matte are real
 * openings. Uses `openGaps` from `litBackdropCutout.ts` as the single opening test so draft, Keep, single-photo and
 * set routes all open the exact same areas and share `litBackdropCutout`'s limits.
 */
export function planCutoutOpenings(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array): CutoutOpeningPlan {
  if (width < 16 || height < 16 || rgba.length !== width * height * 4 || alpha.length !== width * height) return NO_CUTOUT_OPENINGS;
  const grid = toLitBackdropGrid({ width, height, data: rgba }), { w, h, n, rgb } = grid;
  const gridRgba = new Uint8Array(n * 4);
  for (let i = 0; i < n; i += 1) {
    gridRgba[i * 4] = Math.round(rgb[i * 3]!);
    gridRgba[i * 4 + 1] = Math.round(rgb[i * 3 + 1]!);
    gridRgba[i * 4 + 2] = Math.round(rgb[i * 3 + 2]!);
    gridRgba[i * 4 + 3] = 255;
  }
  const gridAlpha = new Uint8Array(n);
  if (w === width && h === height) {
    gridAlpha.set(alpha);
  } else {
    const sum = new Uint32Array(n), count = new Uint16Array(n), column = new Int32Array(width);
    for (let x = 0; x < width; x += 1) column[x] = Math.min(w - 1, Math.floor((x + 0.5) * w / width));
    for (let y = 0; y < height; y += 1) {
      const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
      for (let x = 0; x < width; x += 1) { const g = row + column[x]!; sum[g]! += alpha[y * width + x]!; count[g]! += 1; }
    }
    for (let i = 0; i < n; i += 1) gridAlpha[i] = Math.round(sum[i]! / Math.max(1, count[i]!));
  }
  const win = productWindow(w, h, gridRgba, gridAlpha);
  if (!win) return NO_CUTOUT_OPENINGS;
  const backdrop = fitBackdrop(w, h, gridRgba, gridAlpha);
  if (!backdrop) return NO_CUTOUT_OPENINGS;
  const { left, top, matte: part } = win, { width: pw, height: ph } = part;
  const shadow = new Uint8Array(pw * ph), floorTop = floorRows(w, h, gridAlpha);
  if (floorTop !== null) markCastShadow(part, backdrop, floorTop, left, top, shadow);
  const cleanPart: Matte = shadow.includes(1) ? { ...part, alpha: part.alpha.map((value, i) => shadow[i] ? 0 : value) } : part;
  return cutoutOpeningsOnGrid(w, h, grid, gridAlpha, cleanPart, backdrop, left, top, shadow);
}

/**
 * Refines the edge of ONLY the openings admitted in `plan` at the target resolution `(wholeWidth, wholeHeight)`.
 * Never opens an enclosed area outside a 1-grid-cell collar around an admitted opening.
 */
function markPlannedOpenings(
  matte: Matte,
  left: number,
  top: number,
  wholeWidth: number,
  wholeHeight: number,
  plan: CutoutOpeningPlan,
  openings: Uint8Array,
): void {
  const { opened, width: pw, height: ph } = plan;
  if (!opened || pw <= 0 || ph <= 0) return;
  const { width, height, rgba, alpha } = matte;
  const { components, labels: gridLabels } = labelComponents(opened, pw, ph, 4);
  const gxOf = new Int32Array(width), gyOf = new Int32Array(height);
  for (let x = 0; x < width; x += 1) gxOf[x] = Math.min(pw - 1, Math.floor((left + x + 0.5) * pw / wholeWidth));
  for (let y = 0; y < height; y += 1) gyOf[y] = Math.min(ph - 1, Math.floor((top + y + 0.5) * ph / wholeHeight));
  for (const comp of components) {
    const compPlane = planeWhere(pw * ph, i => gridLabels[i] === comp.id);
    const allowed = dilate(compPlane, pw, ph, 1);
    const x0 = Math.max(0, Math.floor((comp.box.x - 1) * wholeWidth / pw) - left - 1);
    const x1 = Math.min(width - 1, Math.ceil((comp.box.x + comp.box.width + 1) * wholeWidth / pw) - left + 1);
    const y0 = Math.max(0, Math.floor((comp.box.y - 1) * wholeHeight / ph) - top - 1);
    const y1 = Math.min(height - 1, Math.ceil((comp.box.y + comp.box.height + 1) * wholeHeight / ph) - top + 1);
    let r = 0, g = 0, b = 0, count = 0;
    let innerR = 0, innerG = 0, innerB = 0, innerCount = 0;
    for (let y = y0; y <= y1; y += 1) {
      const gy = gyOf[y]!;
      for (let x = x0; x <= x1; x += 1) {
        const gx = gxOf[x]!, gi = gy * pw + gx;
        if (!compPlane[gi]) continue;
        const i = y * width + x;
        if (alpha[i]! < 128) continue;
        const pr = rgba[i * 4]!, pg = rgba[i * 4 + 1]!, pb = rgba[i * 4 + 2]!;
        r += pr; g += pg; b += pb; count += 1;
        if (gx > 0 && gx < pw - 1 && gy > 0 && gy < ph - 1
          && compPlane[gi - 1] && compPlane[gi + 1] && compPlane[gi - pw] && compPlane[gi + pw]) {
          innerR += pr; innerG += pg; innerB += pb; innerCount += 1;
        }
      }
    }
    if (!count) continue;
    const meanR = innerCount ? innerR / innerCount : r / count;
    const meanG = innerCount ? innerG / innerCount : g / count;
    const meanB = innerCount ? innerB / innerCount : b / count;
    const queue: number[] = [];
    for (let y = y0; y <= y1; y += 1) {
      const gy = gyOf[y]!;
      for (let x = x0; x <= x1; x += 1) {
        const gi = gy * pw + gxOf[x]!, i = y * width + x;
        if (!compPlane[gi] || openings[i] || alpha[i]! < 128) continue;
        if (!sameTint(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!, meanR, meanG, meanB)) continue;
        openings[i] = 1; queue.push(i);
      }
    }
    for (let n = 0; n < queue.length; n += 1) {
      const i = queue[n]!, x = i % width, y = (i - x) / width;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue;
        const j = ny * width + nx;
        if (openings[j] || alpha[j]! < 128 || !allowed[gyOf[ny]! * pw + gxOf[nx]!]) continue;
        if (!sameTint(rgba[j * 4]!, rgba[j * 4 + 1]!, rgba[j * 4 + 2]!, meanR, meanG, meanB)) continue;
        openings[j] = 1; queue.push(j);
      }
    }
    // Fill single-pixel noise specks inside the opening without leaving `allowed`.
    for (let y = Math.max(1, y0); y <= Math.min(height - 2, y1); y += 1) {
      const gy = gyOf[y]!;
      for (let x = Math.max(1, x0); x <= Math.min(width - 2, x1); x += 1) {
        const i = y * width + x;
        if (openings[i] || alpha[i]! < 128 || !allowed[gy * pw + gxOf[x]!]) continue;
        if ((openings[i - 1]! + openings[i + 1]! + openings[i - width]! + openings[i + width]!) >= 3) openings[i] = 1;
      }
    }
  }
}

/** Most steps out from a released pixel that the matte's soft rim is followed. */
const RIM_STEPS = 6;

/**
 * What a cut-out gives back to the backdrop, or null when the matte holds none. Enclosed openings are decided once on
 * the fixed 512-px grid via `openGaps` (`planCutoutOpenings`) and refined here at the target size; the outer fringe and
 * the matte's soft rim are read at the target size. Cast shadow stays, as it does without this step.
 */
export function findCutoutRelease(
  width: number,
  height: number,
  rgba: Uint8Array,
  alpha: Uint8Array,
  openingsPlan?: CutoutOpeningPlan,
): Uint8Array | null {
  if (width < 16 || height < 16 || rgba.length !== width * height * 4 || alpha.length !== width * height) return null;
  const win = productWindow(width, height, rgba, alpha);
  if (!win) return null;
  const backdrop = fitBackdrop(width, height, rgba, alpha);
  const { left, top, matte: whole } = win, { width: w, height: h } = whole;
  // A soft-edged grey foot or base fades into the floor just as a shadow does, so a cut-out keeps both. Cast shadow only
  // helps to find the gaps: a handle stands free of the body once the floor beside it is clear. Where the plan has none
  // it is not looked for: at full size that is most of the time this step takes.
  const shadow = new Uint8Array(whole.alpha.length);
  if (backdrop && (!openingsPlan || openingsPlan.opened)) {
    const floorTop = floorRows(width, height, alpha);
    if (floorTop !== null) markCastShadow(whole, backdrop, floorTop, left, top, shadow);
  }
  const matte: Matte = shadow.includes(1) ? { ...whole, alpha: whole.alpha.map((value, i) => shadow[i] ? 0 : value) } : whole;
  let plan = openingsPlan;
  if (!plan) {
    const grid = toLitBackdropGrid({ width, height, data: rgba });
    plan = grid.w === width && grid.h === height
      ? (backdrop ? cutoutOpeningsOnGrid(width, height, grid, alpha, matte, backdrop, left, top, shadow) : NO_CUTOUT_OPENINGS)
      : planCutoutOpenings(width, height, rgba, alpha);
  }
  if (!backdrop && !plan.opened) return null;
  const openings = new Uint8Array(whole.alpha.length);
  if (plan.opened) markPlannedOpenings(matte, left, top, width, height, plan, openings);
  const released = openings.slice();
  if (backdrop) markFringe(whole, backdrop, left, top, released, true);
  const found = finalizeRelease(whole, released, openings, true);
  if (!found) return null;
  const most = new Uint8Array(alpha.length).fill(255);
  for (let y = 0; y < h; y += 1) most.set(found.most.subarray(y * w, (y + 1) * w), (top + y) * width + left);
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
export function releaseBackdropInMatte(
  width: number,
  height: number,
  rgba: Uint8Array,
  alpha: Uint8Array,
  openingsPlan?: CutoutOpeningPlan,
): boolean {
  const most = findCutoutRelease(width, height, rgba, alpha, openingsPlan);
  if (!most) return false;
  let changed = false;
  for (let i = 0; i < alpha.length; i += 1) {
    if (most[i]! < alpha[i]!) { alpha[i] = most[i]!; changed = true; }
  }
  return changed;
}
