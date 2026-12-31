import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { documentSelectionToSource, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import type { Selection } from '@/model/Selection';

import { calmSquares, CALM_SIDE, strandColors, wholeSquares } from './softStrands';

// A cut-out's edge is photographed against its old background: the outermost pixels and semi-transparent hair, fur and
// leaf strands are a mix of both, and on a new background they show as a line of the old wall or a pale rim on black.
// The batches unmix that while they lay the new background (`decontaminateSubjectForeground`); this gives the thing's
// own colors alone, for a mask or a cut layer that keeps its shape.

/** From these shares on a pixel is wholly the thing's, or wholly the background's. */
const SOLID = 247, CLEAR = 8;
/** Below this share a spot inside the thing is a gap in it, as between curls. A fainter one is the finder's doubt: the color there is the thing's. */
const GAP = 128;
/** How many pixels deep the old background reaches into a hard rim, by the photo's shorter side. */
const DEPTH_MIN = 3, DEPTH_MAX = 5, SIDE_PER_DEPTH = 900;
/** Thing and background nearer to each other than this, squared in linear light, need no unmixing and allow none. */
const SAME_COLOR = 0.0025;
/** How far off the line between both colors a hard-rim pixel may lie, as a share of its length, before it is a color of its own. */
const OFF_LINE = 0.3;
/** Below this share of the thing at the inner end of a hard rim, the thing itself is that color there: a pale trim, not a leftover. */
const OWN_RIM = 0.6;
/** An edge pixel is at most this much lighter or darker than the thing behind it. */
const MOST_SHADING = 1.6;
/** Regularization strength when inverting I = a*F + (1-a)*B in linear light on soft strands: prevents noise blow-up as a -> 0. */
const SOFT_LAMBDA = 0.04;
const DIRECTIONS: readonly (readonly [number, number, number])[] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
  [2, 1, Math.hypot(2, 1)], [2, -1, Math.hypot(2, 1)], [-2, 1, Math.hypot(2, 1)], [-2, -1, Math.hypot(2, 1)],
  [1, 2, Math.hypot(1, 2)], [1, -2, Math.hypot(1, 2)], [-1, 2, Math.hypot(1, 2)], [-1, -2, Math.hypot(1, 2)],
];

/** Adaptive step offsets along the 8 compass directions: 1-px precision nearby, reaching 48 px in 13 lookups. */
const SOFT_STEPS = Int32Array.of(1, 2, 3, 4, 5, 6, 8, 11, 15, 20, 27, 36, 48), SOFT_RAYS = 8;
/** Across, down and the length of a step, for each of these directions. */
const SOFT_X = Int32Array.from({ length: SOFT_RAYS }, (_, d) => DIRECTIONS[d]![0]), SOFT_Y = Int32Array.from({ length: SOFT_RAYS }, (_, d) => DIRECTIONS[d]![1]), SOFT_LONG = Float64Array.from({ length: SOFT_RAYS }, (_, d) => DIRECTIONS[d]![2]);

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));
/** The same numbers in the form that sums are made in. */
const LIGHT = Float64Array.from(LINEAR);

/** A photo's pixels as whole numbers: red in the lowest byte, how opaque in the highest. */
const pixelsOf = (rgba: Uint8Array | Uint8ClampedArray): Int32Array => { const bytes = rgba.byteOffset % 4 ? rgba.slice() : rgba; return new Int32Array(bytes.buffer, bytes.byteOffset, bytes.length >> 2); };

/** Straight sRGB RGBA, row by row from the top, and how much of each pixel the cut-out keeps, 0 to 255. */
export interface CutoutEdgePhoto {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array | Uint8ClampedArray;
  readonly kept: Uint8Array;
}

/** The pixels whose color was partly the old background's, by index, and their own color in linear light, three values each. */
interface CutoutEdgeColors {
  readonly at: Int32Array;
  readonly rgb: Float32Array;
}

/** Per direction and step how far that is, and what a color weighs there. */
const SOFT_DIST = Float64Array.from({ length: SOFT_RAYS * SOFT_STEPS.length }, (_, k) => SOFT_STEPS[k % SOFT_STEPS.length]! * SOFT_LONG[Math.floor(k / SOFT_STEPS.length)]!), SOFT_WEIGHT = SOFT_DIST.map((dist) => 1 / (dist * dist));

/** Adds a color and its distance to the first `count` in `buf`, unless one like it is there; returns how many there are now. */
function pushUnique(buf: Float32Array, count: number, r: number, g: number, b: number, dist: number, max: number): number {
  for (let k = 0; k < count; k += 1) {
    const o = k * 4;
    const dr = buf[o]! - r, dg = buf[o + 1]! - g, db = buf[o + 2]! - b;
    if (dr * dr + dg * dg + db * db < 0.0012) {
      if (dist < buf[o + 3]!) buf[o + 3] = dist;
      return count;
    }
  }
  if (count >= max) return count;
  const o = count * 4;
  buf[o] = r; buf[o + 1] = g; buf[o + 2] = b; buf[o + 3] = dist;
  return count + 1;
}

/**
 * Unmixes one soft-alpha edge pixel (`CLEAR < kept < SOLID`) in linear light: the pair of
 * colors, one of the thing and one of the background, that explains it best, looked for in eight directions.
 * Returns whether its own color is now in `outRgb`.
 */
function unmixSoft(
  pixels: Int32Array,
  kept: Uint8Array,
  depth: Uint8Array,
  width: number,
  height: number,
  at: number,
  fgCands: Float32Array,
  bgCands: Float32Array,
  outRgb: Float32Array,
): boolean {
  const x = at % width, y = (at - x) / width;
  const own = pixels[at]!, ir = LIGHT[own & 255]!, ig = LIGHT[own >> 8 & 255]!, ib = LIGHT[own >> 16 & 255]!;
  const alpha = kept[at]! / 255;

  let fgCount = 0, bgCount = 0;

  let fgMeanR = 0, fgMeanG = 0, fgMeanB = 0, fgMeanW = 0;
  let bgMeanR = 0, bgMeanG = 0, bgMeanB = 0, bgMeanW = 0;

  for (let d = 0; d < SOFT_RAYS; d += 1) {
    const dx = SOFT_X[d]!, dy = SOFT_Y[d]!;
    let inside = 0, outside = 0;
    // A color that was met, 0 for none: how opaque it is stands in it, so none that counts is 0.
    let shallowBg = 0, shallowDist = 0;
    let solidFg = 0, solidDist = 0;
    for (let s = 0; s < SOFT_STEPS.length && (inside === 0 || outside === 0); s += 1) {
      const step = SOFT_STEPS[s]!;
      // Colors nearby say more than one far away, which is only looked for where there is none.
      if (step > 8 && fgCount > 0 && bgCount > 0) break;
      const nx = x + dx * step, ny = y + dy * step;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) break;
      const next = ny * width + nx;
      const deep = depth[next]!;
      // Half-covered pixels tell neither color.
      if (deep === 0 ? outside === 1 : inside === 1 || (deep !== 255 && solidFg !== 0)) continue;
      const p = pixels[next]!;
      if (p >>> 24 === 0) continue;
      const dist = SOFT_DIST[d * SOFT_STEPS.length + s]!, w = SOFT_WEIGHT[d * SOFT_STEPS.length + s]!;
      if (inside === 0) {
        if (deep === 255) {
          const r = LIGHT[p & 255]!, g = LIGHT[p >> 8 & 255]!, b = LIGHT[p >> 16 & 255]!;
          fgMeanR += r * w; fgMeanG += g * w; fgMeanB += b * w; fgMeanW += w;
          fgCount = pushUnique(fgCands, fgCount, r, g, b, dist, 3);
          inside = 1;
        } else if (solidFg === 0 && kept[next]! >= SOLID) {
          solidFg = p; solidDist = dist;
        }
      }
      if (outside === 0 && deep === 0) {
        if (shallowBg === 0) {
          shallowBg = p; shallowDist = dist;
        } else {
          const r = LIGHT[p & 255]!, g = LIGHT[p >> 8 & 255]!, b = LIGHT[p >> 16 & 255]!;
          bgMeanR += r * w; bgMeanG += g * w; bgMeanB += b * w; bgMeanW += w;
          bgCount = pushUnique(bgCands, bgCount, r, g, b, dist, 3);
          outside = 1;
        }
      }
    }
    if (inside === 0 && solidFg !== 0) {
      const r = LIGHT[solidFg & 255]!, g = LIGHT[solidFg >> 8 & 255]!, b = LIGHT[solidFg >> 16 & 255]!;
      const w = 0.5 / (solidDist * solidDist);
      fgMeanR += r * w; fgMeanG += g * w; fgMeanB += b * w; fgMeanW += w;
      fgCount = pushUnique(fgCands, fgCount, r, g, b, solidDist + 2, 3);
    }
    if (outside === 0 && shallowBg !== 0) {
      // A 1-pixel gap between curls or comb teeth has only one CLEAR pixel along the ray.
      const r = LIGHT[shallowBg & 255]!, g = LIGHT[shallowBg >> 8 & 255]!, b = LIGHT[shallowBg >> 16 & 255]!;
      const w = 0.5 / (shallowDist * shallowDist);
      bgMeanR += r * w; bgMeanG += g * w; bgMeanB += b * w; bgMeanW += w;
      bgCount = pushUnique(bgCands, bgCount, r, g, b, shallowDist + 2, 3);
    }
  }

  if (fgMeanW > 0) fgCount = pushUnique(fgCands, fgCount, fgMeanR / fgMeanW, fgMeanG / fgMeanW, fgMeanB / fgMeanW, 1, 4);
  if (bgMeanW > 0) bgCount = pushUnique(bgCands, bgCount, bgMeanR / bgMeanW, bgMeanG / bgMeanW, bgMeanB / bgMeanW, 1, 4);
  if (fgCount === 0 || bgCount === 0) return false;

  let bestScore = Infinity;
  let bestFr = 0, bestFg = 0, bestFb = 0, bestBr = 0, bestBg = 0, bestBb = 0;
  let bestSep = 0, bestProj = alpha;
  for (let f = 0; f < fgCount; f += 1) {
    const fo = f * 4;
    const fr = fgCands[fo]!, fg = fgCands[fo + 1]!, fb = fgCands[fo + 2]!, fd = fgCands[fo + 3]!;
    const mr = alpha * fr, mg = alpha * fg, mb = alpha * fb;
    for (let k = 0; k < bgCount; k += 1) {
      const bo = k * 4;
      const br = bgCands[bo]!, bg = bgCands[bo + 1]!, bb = bgCands[bo + 2]!, bd = bgCands[bo + 3]!;
      const dr = fr - br, dg = fg - bg, db = fb - bb;
      const sep = dr * dr + dg * dg + db * db;
      const er = ir - (mr + (1 - alpha) * br);
      const eg = ig - (mg + (1 - alpha) * bg);
      const eb = ib - (mb + (1 - alpha) * bb);
      const alphaErr = er * er + eg * eg + eb * eb;
      // What else is added only makes it worse.
      if (alphaErr >= bestScore) continue;
      let lineErr = alphaErr, proj = alpha;
      if (sep >= SAME_COLOR) {
        const raw = ((ir - br) * dr + (ig - bg) * dg + (ib - bb) * db) / sep;
        proj = Math.max(0, Math.min(1, raw));
        const lr = ir - (br + proj * dr), lg = ig - (bg + proj * dg), lb = ib - (bb + proj * db);
        lineErr = lr * lr + lg * lg + lb * lb;
      }
      const score = alphaErr + 0.5 * lineErr + 0.00015 * (fd + bd);
      if (score < bestScore) {
        bestScore = score;
        bestFr = fr; bestFg = fg; bestFb = fb;
        bestBr = br; bestBg = bg; bestBb = bb;
        bestSep = sep; bestProj = proj;
      }
    }
  }
  if (bestSep < SAME_COLOR) return false;

  const dr = bestFr - bestBr, dg = bestFg - bestBg, db = bestFb - bestBb;
  const lr = ir - (bestBr + bestProj * dr), lg = ig - (bestBg + bestProj * dg), lb = ib - (bestBb + bestProj * db);
  const lineErr = lr * lr + lg * lg + lb * lb;
  const onLine = lineErr <= 0.04 * bestSep;
  // A pixel already at the foreground color (already unmixed or slightly underestimated alpha on a hard edge) must not overshoot past F.
  if (onLine && bestProj >= 0.96) return false;
  // An off-line pixel with its own distinct color (highlight or trim on a high-alpha edge) is left intact.
  if (lineErr > 0.25 * bestSep && alpha > 0.65) return false;
  let a = alpha;
  if (bestProj > alpha) a = onLine ? bestProj : Math.min(1, 0.5 * (alpha + bestProj));
  else if (onLine && alpha > 0.7 && bestProj < alpha) a = 0.5 * (alpha + bestProj);
  const denom = a * a + SOFT_LAMBDA;
  const cr = Math.min(1, Math.max(0, (a * (ir - (1 - a) * bestBr) + SOFT_LAMBDA * bestFr) / denom));
  const cg = Math.min(1, Math.max(0, (a * (ig - (1 - a) * bestBg) + SOFT_LAMBDA * bestFg) / denom));
  const cb = Math.min(1, Math.max(0, (a * (ib - (1 - a) * bestBb) + SOFT_LAMBDA * bestFb) / denom));
  if (Math.abs(cr - ir) + Math.abs(cg - ig) + Math.abs(cb - ib) < 0.002) return false;
  // As at a hard rim: the less of the pixel is the thing's, the more its hue is the thing's, and only the lightness its own.
  const trust = Math.min(1, Math.max(0, (a - 0.6) / 0.4)), light = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb, thingLight = 0.2126 * bestFr + 0.7152 * bestFg + 0.0722 * bestFb;
  const scale = Math.min(MOST_SHADING, Math.max(1 / MOST_SHADING, light / Math.max(1e-4, thingLight)));
  outRgb[0] = Math.min(1, bestFr * scale + trust * (cr - bestFr * scale));
  outRgb[1] = Math.min(1, bestFg * scale + trust * (cg - bestFg * scale));
  outRgb[2] = Math.min(1, bestFb * scale + trust * (cb - bestFb * scale));
  return true;
}

/** What each edge pixel of a cut-out looks like without the old background in it, or null when nothing is mixed in. */
function cutoutEdgeColors(photo: CutoutEdgePhoto): CutoutEdgeColors | null {
  const hair = strandColors(photo.kept, { width: photo.width, height: photo.height, data: photo.rgba });
  if (!hair) return rimColors(photo);
  const told = new Uint8Array(photo.kept.length), many = hair.at.length;
  for (let k = 0; k < many; k += 1) if (hair.much[k]! >= 1) told[hair.at[k]!] = 1;
  const rim = rimColors(photo, told), known = rim?.at.length ?? 0;
  // Where strands are, their own colors; one way passes into the other as in the mask. `before`: where a pixel stands, counted from 1.
  const before = new Int32Array(photo.kept.length), at = new Int32Array(known + many), rgb = new Float32Array(at.length * 3);
  if (rim) { at.set(rim.at); rgb.set(rim.rgb); }
  for (let n = 0; n < known; n += 1) before[at[n]!] = n + 1;
  let next = known;
  for (let k = 0; k < many; k += 1) {
    const pixel = hair.at[k]!, much = hair.much[k]!;
    let n = before[pixel]! - 1;
    if (n < 0) { n = next; next += 1; at[n] = pixel; for (let c = 0; c < 3; c += 1) rgb[n * 3 + c] = LINEAR[photo.rgba[pixel * 4 + c]!]!; }
    for (let c = 0; c < 3; c += 1) rgb[n * 3 + c]! += (hair.rgb[k * 3 + c]! - rgb[n * 3 + c]!) * much;
  }
  return { at: at.subarray(0, next), rgb: rgb.subarray(0, next * 3) };
}

/** The same without a look at strands: along a hard rim, and in a soft one pixel by pixel. `leave` marks what is told already. */
function rimColors({ width, height, rgba, kept }: CutoutEdgePhoto, leave?: Uint8Array): CutoutEdgeColors | null {
  const depths = Math.min(DEPTH_MAX, Math.max(DEPTH_MIN, Math.round(Math.min(width, height) / SIDE_PER_DEPTH) + 2));
  const { rim, depth } = findRim(kept, width, height, depths);
  const count = rim.length;
  if (count === 0) return null;

  let hasSoft = false;
  for (let n = 0; n < count; n += 1) if (kept[rim[n]!]! < SOLID) { hasSoft = true; break; }

  const share = new Float32Array(count).fill(-1), change = new Float32Array(count * 3);
  const softRgb = hasSoft ? new Float32Array(count * 3) : null;
  const softOk = hasSoft ? new Uint8Array(count) : null;
  // Where a pixel of the innermost ring stands in the rim, counted from 1, from the rim's first pixel to its last.
  let first = kept.length, last = 0;
  for (let n = 0; n < count; n += 1) { const at = rim[n]!; if (at < first) first = at; if (at > last) last = at; }
  const slot = new Int32Array(last - first + 1);
  // Which of the hard-rim pixels could be told (1) and which could not (-1).
  const told = new Int8Array(kept.length);
  const fgCands = new Float32Array(8 * 4), bgCands = new Float32Array(8 * 4), tmpRgb = new Float32Array(3);
  const rays = raysTo(depths, depths * 2 + 3), mix = new Float64Array(4), pixels = pixelsOf(rgba);

  for (let n = 0; n < count; n += 1) {
    const at = rim[n]!;
    if (pixels[at]! >>> 24 === 0 || leave?.[at]) continue;
    if (kept[at]! < SOLID && softRgb && softOk) {
      const read = unmixSoft(pixels, kept, depth, width, height, at, fgCands, bgCands, tmpRgb);
      told[at] = read ? 1 : -1;
      if (read) { softOk[n] = 1; softRgb[n * 3] = tmpRgb[0]!; softRgb[n * 3 + 1] = tmpRgb[1]!; softRgb[n * 3 + 2] = tmpRgb[2]!; }
      continue;
    }
    const isRead = unmixHard(pixels, depth, width, height, at, rays, mix);
    told[at] = isRead ? 1 : -1;
    if (!isRead) continue;
    share[n] = mix[3]!;
    change[n * 3] = mix[0]!; change[n * 3 + 1] = mix[1]!; change[n * 3 + 2] = mix[2]!;
    if (depth[at] === depths) slot[at - first] = n + 1;
  }

  const found = new Int32Array(count), colors = new Float32Array(count * 3);
  let many = 0;
  for (let n = 0; n < count; n += 1) {
    const at = rim[n]!;
    if (softOk && softRgb && softOk[n]) {
      if (isOwnRim(slot, first, share, depth, depths, at, width)) continue;
      found[many] = at;
      for (let channel = 0; channel < 3; channel += 1) colors[many * 3 + channel] = softRgb[n * 3 + channel]!;
      many += 1;
      continue;
    }
    const mine = share[n]!;
    if (mine < 0 || mine >= 0.98 || standsAlone(told, at, width) || isOwnRim(slot, first, share, depth, depths, at, width)) continue;
    const much = Math.min(1, (depths + 1 - depth[at]!) / (depths - 1));
    found[many] = at;
    for (let channel = 0; channel < 3; channel += 1) colors[many * 3 + channel] = Math.min(1, Math.max(0, LINEAR[rgba[at * 4 + channel]!]! + much * change[n * 3 + channel]!));
    many += 1;
  }
  return many > 0 ? { at: found.subarray(0, many), rgb: colors.subarray(0, many * 3) } : null;
}

/** A square of a layer with its new pixels, straight sRGB RGBA from the top, as `applyImageRegion` takes them in replace mode. */
export interface CutoutEdgeTile {
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly pixels: Uint8Array;
}

/** Small, so that Undo keeps only what lies along the edge. */
const TILE = 128;

/** The parts of a photo's layer that change when the old background is taken out of a cut-out's edge; none when it left no color. */
export function cutoutEdgeTiles(photo: CutoutEdgePhoto): CutoutEdgeTile[] {
  const { width, height, rgba } = photo, colors = cutoutEdgeColors(photo), tiles = new Map<number, CutoutEdgeTile>();
  colors?.at.forEach((at, n) => {
    const x = at % width, y = (at - x) / width, column = Math.floor(x / TILE), row = Math.floor(y / TILE);
    const key = row * width + column;
    let tile = tiles.get(key);
    if (!tile) {
      const rect = { x: column * TILE, y: row * TILE, w: Math.min(TILE, width - column * TILE), h: Math.min(TILE, height - row * TILE) };
      const pixels = new Uint8Array(rect.w * rect.h * 4);
      for (let line = 0; line < rect.h; line += 1) {
        const from = ((rect.y + line) * width + rect.x) * 4;
        pixels.set(rgba.subarray(from, from + rect.w * 4), line * rect.w * 4);
      }
      tiles.set(key, tile = { rect, pixels });
    }
    const to = ((y - tile.rect.y) * tile.rect.w + x - tile.rect.x) * 4;
    for (let channel = 0; channel < 3; channel += 1) tile.pixels[to + channel] = Math.round(linearToSrgbChannel(colors.rgb[n * 3 + channel]!) * 255);
  });
  return [...tiles.values()];
}

interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** A layer's own picture and what stays of it: its mask, or a selection of the document `layer` lies in. Plain data, which a worker can take. */
export interface CutoutEdgeJob {
  readonly photo: Pixels;
  readonly kept: { readonly mask: Pixels } | { readonly subject: Selection; readonly layer: RasterLayerGeometry };
  /** What stays goes on a layer of its own, where the rest of each square is clear. */
  readonly alone?: boolean;
}

/** How much of each of the photo's pixels stays, 0 to 255, or null when that is told for another size. */
function keptOf({ kept, photo: { height, width } }: CutoutEdgeJob): Uint8Array | null {
  const bytes = new Uint8Array(width * height);
  if ('mask' in kept) {
    const { mask } = kept;
    if (mask.width !== width || mask.height !== height) return null;
    for (let at = 0; at < bytes.length; at += 1) bytes[at] = mask.data[at * 4]!;
    return bytes;
  }
  const coverage = documentSelectionToSource(kept.subject, kept.layer);
  if (coverage.width !== width || coverage.height !== height) return null;
  for (let at = 0; at < bytes.length; at += 1) bytes[at] = Math.round(coverage.data[at]! * 255);
  return bytes;
}

/** `cutoutEdgeTiles` for a layer as it is stored: some 0.2 s for 4 megapixels, so it belongs in a worker. */
export function cutoutEdge(job: CutoutEdgeJob): CutoutEdgeTile[] {
  const { alone, photo: { data: rgba, height, width } } = job, kept = keptOf(job);
  const tiles = kept ? cutoutEdgeTiles({ width, height, rgba, kept }) : [];
  if (alone && kept) for (const { pixels, rect } of tiles) {
    for (let y = 0; y < rect.h; y += 1) {
      for (let x = 0; x < rect.w; x += 1) {
        const alpha = (y * rect.w + x) * 4 + 3;
        pixels[alpha] = Math.round(pixels[alpha]! * kept[(rect.y + y) * width + rect.x + x]! / 255);
      }
    }
  }
  return tiles;
}

/** The kept pixels within `depths` of the outside, and how deep each one lies: 0 outside, 255 beyond the rim. */
function findRim(kept: Uint8Array, width: number, height: number, depths: number): { rim: Int32Array; depth: Uint8Array } {
  const n = kept.length, depth = new Uint8Array(n), side = CALM_SIDE, across = Math.ceil(width / side), whole = wholeSquares(kept, width, height), calm = calmSquares(whole, width, height);
  for (let y = 0; y < height; y += 1) for (let cell = 0, row = Math.floor(y / side) * across; cell < across; cell += 1) {
    const is = whole[row + cell]!, from = y * width + cell * side, to = y * width + Math.min(width, (cell + 1) * side);
    if (is === 2) depth.fill(255, from, to); else if (is === 0) for (let at = from; at < to; at += 1) if (kept[at]! > CLEAR) depth[at] = 255;
  }
  // Every pixel comes in once, ring after ring, so the row of those still to be gone round is the rim itself.
  let rim = new Int32Array(1 << 14), count = 0;
  const roomFor = (more: number) => { if (count + more > rim.length) { const wider = new Int32Array(rim.length * 2); wider.set(rim); rim = wider; } };
  for (let y = 0; y < height; y += 1) for (let cell = 0, row = Math.floor(y / side) * across; cell < across; cell += 1) {
    if (calm[row + cell]) continue;
    roomFor(side);
    for (let x = cell * side, at = y * width + x, end = Math.min(width, x + side); x < end; x += 1, at += 1) {
      const mine = kept[at]!;
      if (mine <= CLEAR) continue;
      if (mine < GAP || (x > 0 && kept[at - 1]! <= CLEAR) || (x < width - 1 && kept[at + 1]! <= CLEAR) || (y > 0 && kept[at - width]! <= CLEAR) || (y < height - 1 && kept[at + width]! <= CLEAR)) { depth[at] = 1; rim[count] = at; count += 1; }
    }
  }
  /** Takes the pixels beside one that are not reached yet, row by row; `below`: only those that are kept less than that. */
  const spread = (at: number, corners: boolean, deep: number, below: number) => {
    const x = at % width, hasLeft = x > 0, hasRight = x + 1 < width;
    roomFor(8);
    const to = rim;
    let next = at - width;
    if (next >= 0) {
      if (corners && hasLeft && depth[next - 1] === 255 && kept[next - 1]! < below) { depth[next - 1] = deep; to[count] = next - 1; count += 1; }
      if (depth[next] === 255 && kept[next]! < below) { depth[next] = deep; to[count] = next; count += 1; }
      if (corners && hasRight && depth[next + 1] === 255 && kept[next + 1]! < below) { depth[next + 1] = deep; to[count] = next + 1; count += 1; }
    }
    if (hasLeft && depth[at - 1] === 255 && kept[at - 1]! < below) { depth[at - 1] = deep; to[count] = at - 1; count += 1; }
    if (hasRight && depth[at + 1] === 255 && kept[at + 1]! < below) { depth[at + 1] = deep; to[count] = at + 1; count += 1; }
    next = at + width;
    if (next < n) {
      if (corners && hasLeft && depth[next - 1] === 255 && kept[next - 1]! < below) { depth[next - 1] = deep; to[count] = next - 1; count += 1; }
      if (depth[next] === 255 && kept[next]! < below) { depth[next] = deep; to[count] = next; count += 1; }
      if (corners && hasRight && depth[next + 1] === 255 && kept[next + 1]! < below) { depth[next + 1] = deep; to[count] = next + 1; count += 1; }
    }
  };
  // A soft edge is all outside, however wide it is.
  for (let k = 0; k < count; k += 1) if (kept[rim[k]!]! < SOLID) spread(rim[k]!, true, 1, SOLID);
  for (let deep = 1, from = 0; deep < depths; deep += 1) {
    const to = count;
    // Every other step also goes over the corners, which keeps the rim about round.
    for (let k = from; k < to; k += 1) spread(rim[k]!, deep % 2 === 0, deep + 1, 256);
    from = to;
  }
  return { rim: rim.subarray(0, count), depth };
}

const lightness = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Per direction how far it goes within `reach`, and what a pixel so many steps away weighs. `starts`: per depth and direction the first step that can meet the thing or the ground, as the rings lie one pixel apart. */
interface Rays { readonly dx: Int32Array; readonly dy: Int32Array; readonly steps: Int32Array; readonly starts: Int32Array; readonly weights: Float64Array }
const MOST_STEPS = 16, RAYS = DIRECTIONS.length;
function raysTo(depths: number, reach: number): Rays {
  const weights = new Float64Array(RAYS * MOST_STEPS), steps = new Int32Array(RAYS), starts = new Int32Array((depths + 1) * RAYS);
  DIRECTIONS.forEach(([dx, dy, long], d) => {
    for (let step = 1; step * long <= reach; step += 1) { steps[d] = step; weights[d * MOST_STEPS + step] = 1 / (step * long) ** 2; }
    for (let deep = 1; deep <= depths; deep += 1) starts[deep * RAYS + d] = Math.ceil(Math.min(deep, depths + 1 - deep) / (Math.abs(dx) + Math.abs(dy)));
  });
  return { dx: Int32Array.from(DIRECTIONS, ([dx]) => dx), dy: Int32Array.from(DIRECTIONS, ([, dy]) => dy), steps, starts, weights };
}

/** What has to be added to a hard-rim pixel to leave only the thing's own color, in three channels, and how much of it that is, in `out`; false where it cannot be told. */
function unmixHard(pixels: Int32Array, depth: Uint8Array, width: number, height: number, at: number, rays: Rays, out: Float64Array): boolean {
  const x = at % width, y = (at - x) / width, { dx, dy, starts, steps, weights } = rays, deepest = depth[at]! * RAYS;
  let tr = 0, tg = 0, tb = 0, tw = 0, br = 0, bg = 0, bb = 0, bw = 0;
  for (let d = 0; d < RAYS; d += 1) {
    const across = dx[d]!, down = dy[d]!, most = steps[d]!, stride = down * width + across;
    let inside = 0, outside = 0;
    let shallowBg = 0, shallowW = 0;
    for (let step = starts[deepest + d]!, nx = x + across * step, ny = y + down * step, next = at + stride * step; step <= most && (inside === 0 || outside === 0); step += 1, nx += across, ny += down, next += stride) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) break;
      const deep = depth[next]!;
      // Between the thing and the ground a pixel tells neither color.
      if (deep !== 0 && (deep !== 255 || inside !== 0)) continue;
      const o = pixels[next]!;
      if (o >>> 24 === 0) continue;
      const weight = weights[d * MOST_STEPS + step]!;
      if (deep === 255) { tr += LIGHT[o & 255]! * weight; tg += LIGHT[o >> 8 & 255]! * weight; tb += LIGHT[o >> 16 & 255]! * weight; tw += weight; inside = 1; }
      // The first pixel outside is often a mix itself; keep it only as fallback for 1-px gaps.
      else if (outside === 0) { outside = -1; shallowBg = o; shallowW = weight * 0.5; }
      else { br += LIGHT[o & 255]! * weight; bg += LIGHT[o >> 8 & 255]! * weight; bb += LIGHT[o >> 16 & 255]! * weight; bw += weight; outside = 1; }
    }
    if (outside === -1) { br += LIGHT[shallowBg & 255]! * shallowW; bg += LIGHT[shallowBg >> 8 & 255]! * shallowW; bb += LIGHT[shallowBg >> 16 & 255]! * shallowW; bw += shallowW; }
  }
  if (tw === 0 || bw === 0) return false;
  const thingR = tr / tw, thingG = tg / tw, thingB = tb / tw, backR = br / bw, backG = bg / bw, backB = bb / bw;
  const lr = thingR - backR, lg = thingG - backG, lb = thingB - backB, mine = pixels[at]!, or = LIGHT[mine & 255]! - backR, og = LIGHT[mine >> 8 & 255]! - backG, ob = LIGHT[mine >> 16 & 255]! - backB;
  const length = lr * lr + lg * lg + lb * lb;
  if (length < SAME_COLOR) return false;
  const share = (lr * or + lg * og + lb * ob) / length, ar = or - share * lr, ag = og - share * lg, ab = ob - share * lb;
  if (ar * ar + ag * ag + ab * ab > OFF_LINE ** 2 * length) return false;
  // The mix taken apart leaves the thing's shading and the photo's noise. The more of the pixel was background, the less its
  // hue can be trusted (dark hair turned orange), so there the hue is the thing's, and only the lightness is the pixel's.
  const own = Math.min(1, Math.max(0, share)), trust = Math.min(1, Math.max(0, (own - 0.75) / 0.25));
  const pureR = thingR + own * ar, pureG = thingG + own * ag, pureB = thingB + own * ab;
  const scale = Math.min(MOST_SHADING, Math.max(1 / MOST_SHADING, lightness(pureR, pureG, pureB) / Math.max(1e-4, lightness(tr, tg, tb) / tw)));
  out[0] = shaded(pureR, thingR * scale, trust) - backR - or;
  out[1] = shaded(pureG, thingG * scale, trust) - backG - og;
  out[2] = shaded(pureB, thingB * scale, trust) - backB - ob;
  out[3] = own;
  return true;
}

/** The thing's color in the pixel's light, and as far as that can be trusted the pixel's own, no further from it than an edge can be. */
function shaded(pure: number, alike: number, trust: number): number {
  const near = Math.min(alike * MOST_SHADING + 0.01, Math.max(alike / MOST_SHADING, pure));
  return alike + trust * (near - alike);
}

/** Whether most pixels beside this one could not be told: changed alone, it would be a speck among them. */
function standsAlone(told: Int8Array, at: number, width: number): boolean {
  const up = at - width, down = at + width;
  if (up > 0 && down + 1 < told.length) return told[up - 1]! + told[up]! + told[up + 1]! + told[at - 1]! + told[at + 1]! + told[down - 1]! + told[down]! + told[down + 1]! < 0;
  let sum = 0;
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (dx !== 0 || dy !== 0) sum += told[at + dy * width + dx] ?? 0;
  return sum < 0;
}

/** Whether the inner end of the rim round a pixel still has the outside's color: then the thing is that color itself. `slot` begins at the pixel `first`. */
function isOwnRim(slot: Int32Array, first: number, share: Float32Array, depth: Uint8Array, depths: number, at: number, width: number): boolean {
  const reach = depths + 2, end = depth.length, x = at % width, isInner = x >= reach && x + reach < width;
  let sum = 0, count = 0;
  // Every other pixel is enough of a line that runs through the whole square.
  for (let dy = -reach; dy <= reach; dy += 2) {
    const middle = at + dy * width;
    for (let beside = Math.max(0, middle - reach), to = Math.min(end - 1, middle + reach); beside <= to;) {
      const deep = depth[beside]!;
      // The rings lie one pixel apart, so the innermost is at least so far off.
      if (deep !== depths) { beside += isInner && deep < depths ? depths - deep : 1; continue; }
      const n = slot[beside - first]!;
      if (n > 0) { sum += share[n - 1]!; count += 1; }
      beside += 1;
    }
  }
  return count > 0 && sum / count < OWN_RIM;
}
