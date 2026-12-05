import type { RgbaImage } from '@/lib/marketplace/types';
import { measureOverlayHalo, type OverlayHaloCounters } from './overlayHalo';
import { extractSurroundContrastMarkMask } from './sceneModelAnalysis';
import type { ScenePixelBox } from './sceneModelTypes';

export interface OverlayInkCoverageCounters {
  reached: number;
  inkModelled: number;
  grown: number;
  refusedTooLarge: number;
}

export interface OverlayInkCoverageResult {
  readonly mask: Uint8Array;
  readonly core: Uint8Array;
  readonly bounds: ScenePixelBox;
  readonly addedInkPixels: number;
  /** Same-ink pixels already inside the mask that joined the core. */
  readonly addedCorePixels: number;
}

const SATURATED_CHROMA = 40;
const MIN_INK_CHROMA = 60;
const MIN_SATURATED_PIXELS = 200;
const COLLAR_PX = 2;

/**
 * Completes a grounded overlay mark with the same-ink pixels the detector missed: holes inside
 * strokes and stroke pieces that run past the product onto the backdrop. A pixel is added only
 * when its chroma matches the mark's measured ink and it connects to the mark through other ink
 * pixels inside the seed box, so unconnected product detail and neutral surfaces stay out.
 * Returns `null` when nothing measurable is missing; callers keep the original mask unchanged.
 */
export function completeOverlayInkCoverage(
  source: RgbaImage,
  extracted: { readonly mask: Uint8Array; readonly core: Uint8Array },
  seedBox: ScenePixelBox,
  counters?: OverlayInkCoverageCounters,
): OverlayInkCoverageResult | null {
  if (counters) counters.reached++;
  const { width, height, data } = source;
  const { mask, core } = extracted;
  if (mask.length !== width * height || core.length !== width * height) return null;
  const x0 = Math.max(0, seedBox.x);
  const y0 = Math.max(0, seedBox.y);
  const x1 = Math.min(width, seedBox.x + seedBox.width);
  const y1 = Math.min(height, seedBox.y + seedBox.height);
  if (x1 - x0 < 3 || y1 - y0 < 3) return null;

  // Ink model: the per-channel median of strongly saturated core pixels.
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  let corePixels = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * width + x;
      if (core[i]! < 128) continue;
      corePixels++;
      const o = i * 4;
      const r = data[o]!, g = data[o + 1]!, b = data[o + 2]!;
      if (Math.max(r, g, b) - Math.min(r, g, b) < SATURATED_CHROMA) continue;
      rs.push(r); gs.push(g); bs.push(b);
    }
  }
  if (rs.length < MIN_SATURATED_PIXELS || rs.length < corePixels * 0.25) return null;
  const median = (values: number[]) => {
    values.sort((a, b) => a - b);
    return values[values.length >> 1]!;
  };
  const ink = [median(rs), median(gs), median(bs)] as const;
  const inkChroma = Math.max(...ink) - Math.min(...ink);
  if (inkChroma < MIN_INK_CHROMA) return null;
  if (counters) counters.inkModelled++;
  const inkMean = (ink[0] + ink[1] + ink[2]) / 3;
  const u = [ink[0] - inkMean, ink[1] - inkMean, ink[2] - inkMean];
  const uNorm = Math.hypot(u[0]!, u[1]!, u[2]!);
  const un = u.map(value => value / uNorm);

  const inkLike = (i: number): boolean => {
    const o = i * 4;
    if (data[o + 3]! < 240) return false;
    const r = data[o]!, g = data[o + 1]!, b = data[o + 2]!;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 0.45 * inkChroma) return false;
    const mean = (r + g + b) / 3;
    const v0 = r - mean, v1 = g - mean, v2 = b - mean;
    const proj = v0 * un[0]! + v1 * un[1]! + v2 * un[2]!;
    if (proj < 0.5 * uNorm) return false;
    const perp = Math.hypot(v0 - proj * un[0]!, v1 - proj * un[1]!, v2 - proj * un[2]!);
    return perp <= 0.35 * proj;
  };

  // Flood through unmasked ink pixels that touch the mark, staying inside the seed box.
  const added = new Uint8Array(width * height);
  const queue: number[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * width + x;
      if (mask[i]! >= 128 || !inkLike(i)) continue;
      let touches = false;
      for (let dy = -1; dy <= 1 && !touches; dy++) {
        const ny = y + dy;
        if (ny < y0 || ny >= y1) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx >= x0 && nx < x1 && mask[ny * width + nx]! >= 128) { touches = true; break; }
        }
      }
      if (touches) { added[i] = 1; queue.push(i); }
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;
    const x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < y0 || ny >= y1) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < x0 || nx >= x1) continue;
        const j = ny * width + nx;
        if (added[j] || mask[j]! >= 128 || !inkLike(j)) continue;
        added[j] = 1;
        queue.push(j);
      }
    }
  }
  const addedInkPixels = queue.length;
  // Same-ink pixels the detector put in the mask but not in the core (twin-rail fallbacks) are
  // still mark: source-backed checks treat everything outside the core as photographed detail and
  // repaint it from the source, which brings the lettering back after a clean fill.
  const coreQueue: number[] = [];
  const inCore = (j: number) => core[j]! >= 128 || added[j] === 1;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * width + x;
      if (inCore(i) || mask[i]! < 128 || !inkLike(i)) continue;
      let touches = false;
      for (let dy = -1; dy <= 1 && !touches; dy++) {
        const ny = y + dy;
        if (ny < y0 || ny >= y1) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx >= x0 && nx < x1 && inCore(ny * width + nx)) { touches = true; break; }
        }
      }
      if (touches) { added[i] = 2; coreQueue.push(i); }
    }
  }
  for (let head = 0; head < coreQueue.length; head++) {
    const i = coreQueue[head]!;
    const x = i % width, y = (i - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < y0 || ny >= y1) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < x0 || nx >= x1) continue;
        const j = ny * width + nx;
        if (added[j] || core[j]! >= 128 || mask[j]! < 128 || !inkLike(j)) continue;
        added[j] = 2;
        coreQueue.push(j);
      }
    }
  }
  const addedCorePixels = coreQueue.length;
  if (addedInkPixels === 0 && addedCorePixels === 0) return null;
  // A large same-colour addition is a product surface, not missed lettering. Core pixels already
  // sit inside the mask, so they never widen the write; they may at most double the core.
  if (addedInkPixels > corePixels * 0.25 || addedCorePixels > corePixels) {
    if (counters) counters.refusedTooLarge++;
    return null;
  }

  const nextCore = core.slice();
  const nextMask = mask.slice();
  for (const i of coreQueue) nextCore[i] = 255;
  for (const i of queue) {
    nextCore[i] = 255;
    const x = i % width, y = (i - x) / width;
    for (let dy = -COLLAR_PX; dy <= COLLAR_PX; dy++) {
      const ny = y + dy;
      if (ny < y0 || ny >= y1) continue;
      for (let dx = -COLLAR_PX; dx <= COLLAR_PX; dx++) {
        const nx = x + dx;
        if (nx >= x0 && nx < x1) nextMask[ny * width + nx] = 255;
      }
    }
  }
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (nextMask[y * width + x]! < 128) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (counters) counters.grown++;
  return {
    mask: nextMask,
    core: nextCore,
    bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
    addedInkPixels,
    addedCorePixels,
  };
}

/**
 * Adds the lettering's measured outline ring and drop shadow (see `measureOverlayHalo`) to a grounded
 * mark, inside the seed box only. Returns `null` when no halo is measured, so the grounding is unchanged.
 */
export function growOverlayHaloCoverage(
  source: RgbaImage,
  grounded: { readonly mask: Uint8Array; readonly core: Uint8Array; readonly bounds: ScenePixelBox },
  seedBox: ScenePixelBox,
  counters?: OverlayHaloCounters,
): { readonly mask: Uint8Array; readonly core: Uint8Array; readonly bounds: ScenePixelBox; readonly haloPixels: number } | null {
  const { width, height } = source;
  const allowed = new Uint8Array(width * height);
  const x0 = Math.max(0, seedBox.x), y0 = Math.max(0, seedBox.y);
  const x1 = Math.min(width, seedBox.x + seedBox.width), y1 = Math.min(height, seedBox.y + seedBox.height);
  for (let y = y0; y < y1; y++) allowed.fill(255, y * width + x0, y * width + x1);
  const halo = measureOverlayHalo(source, grounded.core, allowed, counters);
  if (!halo) return null;
  const mask = grounded.mask.slice(), core = grounded.core.slice();
  let { x: minX, y: minY } = grounded.bounds;
  let maxX = minX + grounded.bounds.width - 1, maxY = minY + grounded.bounds.height - 1;
  let haloPixels = 0;
  for (let i = 0; i < halo.halo.length; i++) {
    if (!halo.halo[i]) continue;
    if (!mask[i]) haloPixels++;
    mask[i] = 255;
    core[i] = 255;
    const x = i % width, y = (i - x) / width;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return { mask, core, bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, haloPixels };
}

/** Mark-stroke grounding: the surround-contrast detector, then same-ink and halo completion when measured. */
export function groundMarkStrokeWithInkCoverage(
  source: RgbaImage,
  seedBox: ScenePixelBox,
  counters?: OverlayInkCoverageCounters,
  haloCounters?: OverlayHaloCounters,
): { readonly mask: Uint8Array; readonly core: Uint8Array; readonly bounds: ScenePixelBox } | null {
  const extracted = extractSurroundContrastMarkMask(source, seedBox);
  if (!extracted) return null;
  const completed = completeOverlayInkCoverage(source, extracted, seedBox, counters);
  const inked = completed ? { mask: completed.mask, core: completed.core, bounds: completed.bounds } : extracted;
  const haloed = growOverlayHaloCoverage(source, inked, seedBox, haloCounters);
  return haloed ? { mask: haloed.mask, core: haloed.core, bounds: haloed.bounds } : inked;
}
