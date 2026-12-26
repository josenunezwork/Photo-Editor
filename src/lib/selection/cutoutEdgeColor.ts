import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { documentSelectionToSource, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import type { Selection } from '@/model/Selection';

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
/** Maximum BFS propagation distance across wide fur/curl bands to carry nearest core/background colors into thin strands. */
const PROP_MAX = 64;

const DIRECTIONS: readonly (readonly [number, number, number])[] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
  [2, 1, Math.hypot(2, 1)], [2, -1, Math.hypot(2, 1)], [-2, 1, Math.hypot(2, 1)], [-2, -1, Math.hypot(2, 1)],
  [1, 2, Math.hypot(1, 2)], [1, -2, Math.hypot(1, 2)], [-1, 2, Math.hypot(1, 2)], [-1, -2, Math.hypot(1, 2)],
];

/** Adaptive step offsets along the 8 compass directions: 1-px precision nearby, reaching 48 px in 13 lookups. */
const SOFT_STEPS = [1, 2, 3, 4, 5, 6, 8, 11, 15, 20, 27, 36, 48] as const;

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));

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

/** Propagates nearest sure linear RGB colors across rim pixels inside their bounding box by 8-connected BFS up to `PROP_MAX` steps. */
function propagateEdgeColors(
  rgba: Uint8Array | Uint8ClampedArray,
  kept: Uint8Array,
  depth: Uint8Array,
  rim: Int32Array,
  rimSlot: Int32Array,
  rx0: number,
  ry0: number,
  rw: number,
  width: number,
  height: number,
  wantCore: boolean,
): Float32Array {
  const count = rim.length;
  const out = new Float32Array(count * 4); // r, g, b, dist (0 = unset)
  const queue = new Int32Array(count);
  let head = 0, tail = 0;

  const isSource = (p: number, strict: boolean): boolean => {
    if (rgba[p * 4 + 3] === 0) return false;
    if (wantCore) return strict ? depth[p] === 255 : kept[p]! >= SOLID;
    if (kept[p]! > CLEAR) return false;
    if (!strict) return true;
    const x = p % width, y = (p - x) / width;
    return (x > 0 && kept[p - 1]! <= CLEAR) || (x < width - 1 && kept[p + 1]! <= CLEAR)
      || (y > 0 && kept[p - width]! <= CLEAR) || (y < height - 1 && kept[p + width]! <= CLEAR);
  };

  const seed = (strict: boolean) => {
    for (let n = 0; n < count; n += 1) {
      if (out[n * 4 + 3]! > 0) continue;
      const at = rim[n]!, x = at % width, y = (at - x) / width;
      let r = 0, g = 0, b = 0, hits = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if ((dx === 0 && dy === 0) || nx < 0 || nx >= width) continue;
          const nb = ny * width + nx;
          if (!isSource(nb, strict)) continue;
          r += LINEAR[rgba[nb * 4]!]!;
          g += LINEAR[rgba[nb * 4 + 1]!]!;
          b += LINEAR[rgba[nb * 4 + 2]!]!;
          hits += 1;
        }
      }
      if (hits > 0) {
        out[n * 4] = r / hits;
        out[n * 4 + 1] = g / hits;
        out[n * 4 + 2] = b / hits;
        out[n * 4 + 3] = 1;
        queue[tail++] = n;
      }
    }
  };

  const drain = () => {
    while (head < tail) {
      const n = queue[head++]!;
      const dist = out[n * 4 + 3]!;
      if (dist >= PROP_MAX) continue;
      const at = rim[n]!, x = at % width, y = (at - x) / width;
      const r = out[n * 4]!, g = out[n * 4 + 1]!, b = out[n * 4 + 2]!;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const rowOff = (ny - ry0) * rw - rx0;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if ((dx === 0 && dy === 0) || nx < 0 || nx >= width) continue;
          const m = rimSlot[rowOff + nx]!;
          if (m < 0 || out[m * 4 + 3]! > 0) continue;
          out[m * 4] = r;
          out[m * 4 + 1] = g;
          out[m * 4 + 2] = b;
          out[m * 4 + 3] = dist + 1;
          queue[tail++] = m;
        }
      }
    }
  };

  seed(true);
  if (tail === 0) seed(false);
  drain();
  if (tail < count) { seed(false); drain(); }
  return out;
}

/**
 * Unmixes one soft-alpha edge pixel (`CLEAR < kept < SOLID`) in linear light using fast adaptive-step compass rays
 * plus optional BFS-propagated fallbacks when a wide fur/curl band exceeds ray reach.
 * Returns `1` if unmixed into `outRgb`, `0` if unchanged, or `-1` if either foreground or background was out of reach.
 */
function unmixSoft(
  rgba: Uint8Array | Uint8ClampedArray,
  kept: Uint8Array,
  depth: Uint8Array,
  width: number,
  height: number,
  at: number,
  propF: Float32Array | null,
  propB: Float32Array | null,
  slot: number,
  fgCands: Float32Array,
  bgCands: Float32Array,
  outRgb: Float32Array,
): -1 | 0 | 1 {
  const x = at % width, y = (at - x) / width;
  const ir = LINEAR[rgba[at * 4]!]!, ig = LINEAR[rgba[at * 4 + 1]!]!, ib = LINEAR[rgba[at * 4 + 2]!]!;
  const alpha = kept[at]! / 255;

  let fgCount = 0, bgCount = 0;
  const pushUnique = (buf: Float32Array, count: number, r: number, g: number, b: number, dist: number, max: number): number => {
    for (let k = 0; k < count; k += 1) {
      const o = k * 4;
      const dr = buf[o]! - r, dg = buf[o + 1]! - g, db = buf[o + 2]! - b;
      if (dr * dr + dg * dg + db * db < 0.0012) {
        if (dist < buf[o + 3]!) buf[o + 3] = dist;
        return count;
      }
    }
    if (count < max) {
      const o = count * 4;
      buf[o] = r; buf[o + 1] = g; buf[o + 2] = b; buf[o + 3] = dist;
      return count + 1;
    }
    return count;
  };

  let fgMeanR = 0, fgMeanG = 0, fgMeanB = 0, fgMeanW = 0;
  let bgMeanR = 0, bgMeanG = 0, bgMeanB = 0, bgMeanW = 0;

  for (let d = 0; d < 8; d += 1) {
    const [dx, dy, long] = DIRECTIONS[d]!;
    let inside = 0, outside = 0;
    let shallowBg = -1, shallowDist = 0;
    let solidFg = -1, solidDist = 0;
    for (let s = 0; s < SOFT_STEPS.length && (inside === 0 || outside === 0); s += 1) {
      const step = SOFT_STEPS[s]!;
      const nx = x + dx * step, ny = y + dy * step;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) break;
      const next = ny * width + nx;
      if (rgba[next * 4 + 3] === 0) continue;
      const dist = step * long;
      const w = 1 / (dist * dist);
      if (inside === 0) {
        if (depth[next] === 255) {
          const r = LINEAR[rgba[next * 4]!]!, g = LINEAR[rgba[next * 4 + 1]!]!, b = LINEAR[rgba[next * 4 + 2]!]!;
          fgMeanR += r * w; fgMeanG += g * w; fgMeanB += b * w; fgMeanW += w;
          fgCount = pushUnique(fgCands, fgCount, r, g, b, dist, 3);
          inside = 1;
        } else if (solidFg < 0 && kept[next]! >= SOLID) {
          solidFg = next; solidDist = dist;
        }
      }
      if (outside === 0 && kept[next]! <= CLEAR) {
        if (shallowBg < 0) {
          shallowBg = next; shallowDist = dist;
        } else {
          const r = LINEAR[rgba[next * 4]!]!, g = LINEAR[rgba[next * 4 + 1]!]!, b = LINEAR[rgba[next * 4 + 2]!]!;
          bgMeanR += r * w; bgMeanG += g * w; bgMeanB += b * w; bgMeanW += w;
          bgCount = pushUnique(bgCands, bgCount, r, g, b, dist, 3);
          outside = 1;
        }
      }
    }
    if (inside === 0 && solidFg >= 0) {
      const r = LINEAR[rgba[solidFg * 4]!]!, g = LINEAR[rgba[solidFg * 4 + 1]!]!, b = LINEAR[rgba[solidFg * 4 + 2]!]!;
      const w = 0.5 / (solidDist * solidDist);
      fgMeanR += r * w; fgMeanG += g * w; fgMeanB += b * w; fgMeanW += w;
      fgCount = pushUnique(fgCands, fgCount, r, g, b, solidDist + 2, 3);
    }
    if (outside === 0 && shallowBg >= 0) {
      // A 1-pixel gap between curls or comb teeth has only one CLEAR pixel along the ray.
      const r = LINEAR[rgba[shallowBg * 4]!]!, g = LINEAR[rgba[shallowBg * 4 + 1]!]!, b = LINEAR[rgba[shallowBg * 4 + 2]!]!;
      const w = 0.5 / (shallowDist * shallowDist);
      bgMeanR += r * w; bgMeanG += g * w; bgMeanB += b * w; bgMeanW += w;
      bgCount = pushUnique(bgCands, bgCount, r, g, b, shallowDist + 2, 3);
    }
  }

  if (fgMeanW > 0) fgCount = pushUnique(fgCands, fgCount, fgMeanR / fgMeanW, fgMeanG / fgMeanW, fgMeanB / fgMeanW, 1, 4);
  if (bgMeanW > 0) bgCount = pushUnique(bgCands, bgCount, bgMeanR / bgMeanW, bgMeanG / bgMeanW, bgMeanB / bgMeanW, 1, 4);
  if (propF && propF[slot * 4 + 3]! > 0) {
    fgCount = pushUnique(fgCands, fgCount, propF[slot * 4]!, propF[slot * 4 + 1]!, propF[slot * 4 + 2]!, propF[slot * 4 + 3]! + 4, 5);
  }
  if (propB && propB[slot * 4 + 3]! > 0) {
    bgCount = pushUnique(bgCands, bgCount, propB[slot * 4]!, propB[slot * 4 + 1]!, propB[slot * 4 + 2]!, propB[slot * 4 + 3]! + 4, 5);
  }
  if (fgCount === 0 || bgCount === 0) return propF ? 0 : -1;

  let bestScore = Infinity;
  let bestFr = 0, bestFg = 0, bestFb = 0, bestBr = 0, bestBg = 0, bestBb = 0;
  let bestSep = 0, bestProj = alpha;
  for (let f = 0; f < fgCount; f += 1) {
    const fo = f * 4;
    const fr = fgCands[fo]!, fg = fgCands[fo + 1]!, fb = fgCands[fo + 2]!, fd = fgCands[fo + 3]!;
    for (let k = 0; k < bgCount; k += 1) {
      const bo = k * 4;
      const br = bgCands[bo]!, bg = bgCands[bo + 1]!, bb = bgCands[bo + 2]!, bd = bgCands[bo + 3]!;
      const dr = fr - br, dg = fg - bg, db = fb - bb;
      const sep = dr * dr + dg * dg + db * db;
      const er = ir - (alpha * fr + (1 - alpha) * br);
      const eg = ig - (alpha * fg + (1 - alpha) * bg);
      const eb = ib - (alpha * fb + (1 - alpha) * bb);
      const alphaErr = er * er + eg * eg + eb * eb;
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
  if (bestSep < SAME_COLOR) return 0;

  const dr = bestFr - bestBr, dg = bestFg - bestBg, db = bestFb - bestBb;
  const lr = ir - (bestBr + bestProj * dr), lg = ig - (bestBg + bestProj * dg), lb = ib - (bestBb + bestProj * db);
  const lineErr = lr * lr + lg * lg + lb * lb;
  const onLine = lineErr <= 0.04 * bestSep;
  // A pixel already at the foreground color (already unmixed or slightly underestimated alpha on a hard edge) must not overshoot past F.
  if (onLine && bestProj >= 0.96) return 0;
  // An off-line pixel with its own distinct color (highlight or trim on a high-alpha edge) is left intact.
  if (lineErr > 0.25 * bestSep && alpha > 0.65) return 0;
  let a = alpha;
  if (bestProj > alpha) a = onLine ? bestProj : Math.min(1, 0.5 * (alpha + bestProj));
  else if (onLine && alpha > 0.7 && bestProj < alpha) a = 0.5 * (alpha + bestProj);
  const denom = a * a + SOFT_LAMBDA;
  const cr = Math.min(1, Math.max(0, (a * (ir - (1 - a) * bestBr) + SOFT_LAMBDA * bestFr) / denom));
  const cg = Math.min(1, Math.max(0, (a * (ig - (1 - a) * bestBg) + SOFT_LAMBDA * bestFg) / denom));
  const cb = Math.min(1, Math.max(0, (a * (ib - (1 - a) * bestBb) + SOFT_LAMBDA * bestFb) / denom));
  if (Math.abs(cr - ir) + Math.abs(cg - ig) + Math.abs(cb - ib) < 0.002) return 0;
  outRgb[0] = cr; outRgb[1] = cg; outRgb[2] = cb;
  return 1;
}

/** What each edge pixel of a cut-out looks like without the old background in it, or null when nothing is mixed in. */
function cutoutEdgeColors({ width, height, rgba, kept }: CutoutEdgePhoto): CutoutEdgeColors | null {
  const depths = Math.min(DEPTH_MAX, Math.max(DEPTH_MIN, Math.round(Math.min(width, height) / SIDE_PER_DEPTH) + 2));
  const { rim, depth } = findRim(kept, width, height, depths);
  const count = rim.length;
  if (count === 0) return null;

  let hasSoft = false;
  for (let n = 0; n < count; n += 1) if (kept[rim[n]!]! < SOLID) { hasSoft = true; break; }

  const share = new Float32Array(count).fill(-1), change = new Float32Array(count * 3);
  const softRgb = hasSoft ? new Float32Array(count * 3) : null;
  const softOk = hasSoft ? new Uint8Array(count) : null;
  const missed: number[] = [];
  const slot = new Map<number, number>();
  // Which of the hard-rim pixels could be told (1) and which could not (-1).
  const told = new Int8Array(kept.length);
  const fgCands = new Float32Array(8 * 4), bgCands = new Float32Array(8 * 4), tmpRgb = new Float32Array(3);
  const reach = depths * 2 + 3;

  for (let n = 0; n < count; n += 1) {
    const at = rim[n]!;
    if (rgba[at * 4 + 3]! === 0) continue;
    if (kept[at]! < SOLID && softRgb && softOk) {
      const status = unmixSoft(rgba, kept, depth, width, height, at, null, null, n, fgCands, bgCands, tmpRgb);
      if (status === 1) {
        softOk[n] = 1;
        softRgb[n * 3] = tmpRgb[0]!; softRgb[n * 3 + 1] = tmpRgb[1]!; softRgb[n * 3 + 2] = tmpRgb[2]!;
        told[at] = 1;
      } else if (status === -1) {
        missed.push(n);
      } else {
        told[at] = -1;
      }
      continue;
    }
    const mix = unmixHard(rgba, kept, depth, width, height, at, reach);
    told[at] = mix ? 1 : -1;
    if (!mix) continue;
    share[n] = mix.share;
    change.set(mix.change, n * 3);
    if (depth[at] === depths) slot.set(at, n);
  }

  // Only run BFS color propagation when some soft pixel in a wide fur/curl band could not reach core or background by rays.
  if (missed.length > 0 && softRgb && softOk) {
    let rx0 = width, ry0 = height, rx1 = 0, ry1 = 0;
    for (let n = 0; n < count; n += 1) {
      const at = rim[n]!, x = at % width, y = (at - x) / width;
      if (x < rx0) rx0 = x; if (x > rx1) rx1 = x;
      if (y < ry0) ry0 = y; if (y > ry1) ry1 = y;
    }
    rx0 = Math.max(0, rx0 - 1); ry0 = Math.max(0, ry0 - 1);
    rx1 = Math.min(width - 1, rx1 + 1); ry1 = Math.min(height - 1, ry1 + 1);
    const rw = rx1 - rx0 + 1, rh = ry1 - ry0 + 1;
    const rimSlot = new Int32Array(rw * rh).fill(-1);
    for (let n = 0; n < count; n += 1) {
      const at = rim[n]!, x = at % width, y = (at - x) / width;
      rimSlot[(y - ry0) * rw + (x - rx0)] = n;
    }
    const propF = propagateEdgeColors(rgba, kept, depth, rim, rimSlot, rx0, ry0, rw, width, height, true);
    const propB = propagateEdgeColors(rgba, kept, depth, rim, rimSlot, rx0, ry0, rw, width, height, false);
    for (let k = 0; k < missed.length; k += 1) {
      const n = missed[k]!, at = rim[n]!;
      const status = unmixSoft(rgba, kept, depth, width, height, at, propF, propB, n, fgCands, bgCands, tmpRgb);
      if (status === 1) {
        softOk[n] = 1;
        softRgb[n * 3] = tmpRgb[0]!; softRgb[n * 3 + 1] = tmpRgb[1]!; softRgb[n * 3 + 2] = tmpRgb[2]!;
        told[at] = 1;
      } else {
        told[at] = -1;
      }
    }
  }

  const found: number[] = [], colors: number[] = [];
  for (let n = 0; n < count; n += 1) {
    const at = rim[n]!;
    if (softOk?.[n]) {
      found.push(at);
      colors.push(softRgb![n * 3]!, softRgb![n * 3 + 1]!, softRgb![n * 3 + 2]!);
      continue;
    }
    const mine = share[n]!;
    if (mine < 0 || mine >= 0.98 || standsAlone(told, at, width) || isOwnRim(slot, share, at, width, depths + 2)) continue;
    const much = Math.min(1, (depths + 1 - depth[at]!) / (depths - 1));
    found.push(at);
    for (let channel = 0; channel < 3; channel += 1) {
      colors.push(Math.min(1, Math.max(0, LINEAR[rgba[at * 4 + channel]!]! + much * change[n * 3 + channel]!)));
    }
  }
  return found.length > 0 ? { at: Int32Array.from(found), rgb: Float32Array.from(colors) } : null;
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
  const n = kept.length;
  const depth = new Uint8Array(n).fill(255);
  for (let at = 0; at < n; at += 1) if (kept[at]! <= CLEAR) depth[at] = 0;
  const rim: number[] = [];
  let from: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0, at = y * width; x < width; x += 1, at += 1) {
      if (depth[at] === 0) continue;
      const beside = (x > 0 && depth[at - 1] === 0) || (x < width - 1 && depth[at + 1] === 0)
        || (y > 0 && depth[at - width] === 0) || (y < height - 1 && depth[at + width] === 0);
      if (beside || kept[at]! < GAP) { depth[at] = 1; from.push(at); }
    }
  }
  const spread = (at: number, corners: boolean, take: (beside: number) => void) => {
    const x = at % width;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const beside = at + dy * width + dx;
      if ((corners || dx === 0 || dy === 0) && x + dx >= 0 && x + dx < width && beside >= 0 && beside < n && depth[beside] === 255) take(beside);
    }
  };
  // A soft edge is all outside, however wide it is.
  for (let k = 0; k < from.length; k += 1) {
    if (kept[from[k]!]! < SOLID) spread(from[k]!, true, (beside) => { if (kept[beside]! < SOLID) { depth[beside] = 1; from.push(beside); } });
  }
  for (let deep = 1; deep <= depths; deep += 1) {
    const next: number[] = [];
    for (const at of from) {
      rim.push(at);
      // Every other step also goes over the corners, which keeps the rim about round.
      if (deep < depths) spread(at, deep % 2 === 0, (beside) => { depth[beside] = deep + 1; next.push(beside); });
    }
    from = next;
  }
  return { rim: Int32Array.from(rim), depth };
}

const lightness = ([r = 0, g = 0, b = 0]: readonly number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** How much of a hard-rim pixel is the thing's own color, and what has to be added to leave only that; null where it cannot be told. */
function unmixHard(rgba: Uint8Array | Uint8ClampedArray, kept: Uint8Array, depth: Uint8Array, width: number, height: number, at: number, reach: number) {
  const x = at % width, y = (at - x) / width;
  const thing = [0, 0, 0, 0], behind = [0, 0, 0, 0];
  const add = (sum: number[], from: number, weight: number) => {
    for (let channel = 0; channel < 3; channel += 1) sum[channel]! += LINEAR[rgba[from * 4 + channel]!]! * weight;
    sum[3]! += weight;
  };
  for (const [dx, dy, long] of DIRECTIONS) {
    let inside = 0, outside = 0;
    let shallowBg = -1, shallowW = 0;
    for (let step = 1; step * long <= reach && (inside === 0 || outside === 0); step += 1) {
      const nx = x + dx * step, ny = y + dy * step;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) break;
      const next = ny * width + nx;
      if (rgba[next * 4 + 3] === 0) continue;
      const weight = 1 / (step * long) ** 2;
      if (depth[next] === 255 && inside === 0) { add(thing, next, weight); inside = 1; }
      // The first pixel outside is often a mix itself; keep it only as fallback for 1-px gaps.
      else if (kept[next]! <= CLEAR) {
        if (outside === 0) { outside = -1; shallowBg = next; shallowW = weight * 0.5; }
        else { add(behind, next, weight); outside = 1; }
      }
    }
    if (outside === -1 && shallowBg >= 0) add(behind, shallowBg, shallowW);
  }
  if (thing[3] === 0 || behind[3] === 0) return null;
  const line = [0, 0, 0], off = [0, 0, 0];
  let length = 0, along = 0;
  for (let channel = 0; channel < 3; channel += 1) {
    const back = behind[channel]! / behind[3]!;
    line[channel] = thing[channel]! / thing[3]! - back;
    off[channel] = LINEAR[rgba[at * 4 + channel]!]! - back;
    length += line[channel]! ** 2;
    along += line[channel]! * off[channel]!;
  }
  if (length < SAME_COLOR) return null;
  const share = along / length;
  let aside = 0;
  for (let channel = 0; channel < 3; channel += 1) aside += (off[channel]! - share * line[channel]!) ** 2;
  if (aside > OFF_LINE ** 2 * length) return null;
  // The mix taken apart leaves the thing's shading and the photo's noise. The more of the pixel was background, the less its
  // hue can be trusted (dark hair turned orange), so there the hue is the thing's, and only the lightness is the pixel's.
  const own = Math.min(1, Math.max(0, share)), trust = Math.min(1, Math.max(0, (own - 0.75) / 0.25));
  const pure = line.map((value, channel) => thing[channel]! / thing[3]! + own * (off[channel]! - share * value));
  const light = lightness(pure), thingLight = lightness(thing) / thing[3]!;
  const scale = Math.min(MOST_SHADING, Math.max(1 / MOST_SHADING, light / Math.max(1e-4, thingLight)));
  const change = pure.map((value, channel) => {
    const alike = thing[channel]! / thing[3]! * scale;
    const near = Math.min(alike * MOST_SHADING + 0.01, Math.max(alike / MOST_SHADING, value));
    return alike + trust * (near - alike) - behind[channel]! / behind[3]! - off[channel]!;
  });
  return { share: own, change };
}

/** Whether most pixels beside this one could not be told: changed alone, it would be a speck among them. */
function standsAlone(told: Int8Array, at: number, width: number): boolean {
  let sum = 0;
  for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (dx !== 0 || dy !== 0) sum += told[at + dy * width + dx] ?? 0;
  return sum < 0;
}

/** Whether the inner end of the rim round a pixel still has the outside's color: then the thing is that color itself. */
function isOwnRim(inner: ReadonlyMap<number, number>, share: Float32Array, at: number, width: number, reach: number): boolean {
  let sum = 0, count = 0;
  // Every other pixel is enough of a line that runs through the whole square.
  for (let dy = -reach; dy <= reach; dy += 2) for (let dx = -reach; dx <= reach; dx += 1) {
    const n = inner.get(at + dy * width + dx);
    if (n !== undefined) { sum += share[n]!; count += 1; }
  }
  return count > 0 && sum / count < OWN_RIM;
}
