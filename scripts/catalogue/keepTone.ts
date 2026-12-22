// Which pixels --keep-tone must leave exactly as they are. The sweep analysis counts a firm cast shadow as product; kept
// whole, that shadow would end in a hard gray edge on the white backdrop, so it is told apart from the product here.
import { srgbToLinearChannel } from '@/lib/color/color';
import type { DecodedSource } from '../marketplaceBatch/decode';
import type { PlainSweepAnalysis } from './consistency';

/** A shadow darkens every channel of the backdrop alike; below this share it is taken for a dark product. */
const SHADOW_LEVEL_MIN = 0.35, SHADOW_TINT_MAX = 0.12;
/** Largest change in a 3 × 3 patch, in sRGB steps. A product's own outline is steeper, so the search stops there. */
const SOFT_STEP_MAX = 10;
const EDGE_REACH = 2;
/** On a backdrop this close to white a kept shadow leaves no visible edge, so nothing there needs lightening. */
const WHITE_BACKDROP = 248;

const toLinear = Float64Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));

/** 1 where the solid product is, 0 for backdrop, its cast shadow and the blended edge between them. */
export function productPixels({ width, height, rgba }: DecodedSource, sweep: PlainSweepAnalysis): Uint8Array {
  const { analysisAlpha, grid, gw, x0T, x1T, fxT, y0T, y1T, fyT } = sweep;
  const shadowLike = (x: number, y: number): boolean => {
    const p = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) {
      let low = 255, high = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const v = rgba[(Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx))) * 4 + c]!;
        if (v < low) low = v;
        if (v > high) high = v;
      }
      if (high - low > SOFT_STEP_MAX) return false;
    }
    const x0 = x0T[x]!, x1 = x1T[x]!, fx = fxT[x]!, y0 = y0T[y]! * gw, y1 = y1T[y]! * gw, fy = fyT[y]!;
    let least = Infinity, most = 0, darkest = 255;
    for (let c = 0; c < 3; c++) {
      const field = (grid[(y0 + x0) * 3 + c]! * (1 - fx) + grid[(y0 + x1) * 3 + c]! * fx) * (1 - fy)
        + (grid[(y1 + x0) * 3 + c]! * (1 - fx) + grid[(y1 + x1) * 3 + c]! * fx) * fy;
      darkest = Math.min(darkest, field);
      const ratio = toLinear[rgba[p + c]!]! / Math.max(0.05, toLinear[Math.round(Math.max(1, Math.min(255, field)))]!);
      least = Math.min(least, ratio); most = Math.max(most, ratio);
    }
    return darkest < WHITE_BACKDROP && most >= SHADOW_LEVEL_MIN && most <= 1.02 && most - least <= SHADOW_TINT_MAX;
  };
  // Search inward from the backdrop, so a gray part enclosed by the product is never taken for shadow.
  const product = Uint8Array.from(analysisAlpha, value => value === 255 ? 1 : 0), queue: number[] = [], shadow: number[] = [];
  for (let i = 0; i < product.length; i++) if (!product[i]) queue.push(i);
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!, x = i % width, y = (i - x) / width;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy, j = ny * width + nx;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || product[j] !== 1 || !shadowLike(nx, ny)) continue;
      product[j] = 0; queue.push(j); shadow.push(j);
    }
  }
  for (const i of shadow) {
    const x = i % width, y = (i - x) / width;
    for (let ny = Math.max(0, y - EDGE_REACH); ny <= Math.min(height - 1, y + EDGE_REACH); ny++) {
      product.fill(0, ny * width + Math.max(0, x - EDGE_REACH), ny * width + Math.min(width - 1, x + EDGE_REACH) + 1);
    }
  }
  return product;
}

/** Steps of change a pixel may show before it counts as moved: a near-white backdrop is cleaned by less than this. */
const MOVED_MIN = 4;

/**
 * Whether whitening the backdrop may have lightened the product. White lettering and openings, or a gray part and its
 * shadow, look the same to the sweep analysis, so a change inside the silhouette counts whatever it really was. On a gray
 * backdrop a pale part at the outline can be cleared without leaving a trace in the silhouette, so every such photo counts.
 */
export function mayHaveMovedProduct({ rgba }: DecodedSource, corrected: Uint8Array, sweep: PlainSweepAnalysis): boolean {
  if (Math.min(...sweep.borderRgb) < WHITE_BACKDROP) return true;
  const { cleanSweep, dist3 } = sweep, silhouette = sweep.closedSubject ?? sweep.analysisAlpha;
  let moved = 0;
  for (let i = 0; i < silhouette.length; i++) {
    // The band beside the backdrop is blended on purpose; `dist3` is three times the distance to the backdrop.
    if (silhouette[i]! < 128 || (!cleanSweep[i] && dist3[i]! < 11)) continue;
    const p = i * 4;
    if (Math.max(Math.abs(corrected[p]! - rgba[p]!), Math.abs(corrected[p + 1]! - rgba[p + 1]!), Math.abs(corrected[p + 2]! - rgba[p + 2]!)) > MOVED_MIN) moved++;
  }
  return moved > 16;
}
