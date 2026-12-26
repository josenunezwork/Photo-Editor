/**
 * Irreversible pixel destruction for Edit ▸ Hide Private Details….
 *
 * Every redaction style enforces a hard information bottleneck before producing pixels:
 * - Blocks: collapses each coarse grid cell strictly to its per-channel mean, discards the source pixels, then applies
 *   fresh per-block random disorder (and slight neighbor-mean mixing) strictly from the block means and a seed.
 *   A face is at most 8 blocks wide; a line of writing or number plate is at most 2 blocks high.
 * - Blur: runs a 3-pass separable box blur (`boxBlurSeparable`) strictly over the disordered blocks image, never over
 *   the original photo pixels.
 * - Solid: fills the masked pixels with opaque neutral charcoal, retaining zero bits of the original pixels.
 */

import { boxBlurSeparable } from '@/lib/pixelOps/scalarFieldFilter';

import {
  HIDE_PRIVATE_SOLID_RGBA,
  type HidePrivateContours,
  type HidePrivateKind,
  type HidePrivatePoint,
  type HidePrivateRect,
  type HidePrivateRegion,
  type HidePrivateStyle,
} from './hidePrivateTypes';

export interface RgbaImageBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface RenderedRedactionPatch {
  /** Patch origin in source pixel coordinates. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Opaque redacted pixels inside hidden regions, transparent [0,0,0,0] outside. */
  readonly rgba: Uint8Array;
  /** Binary coverage mask (255 = hidden, 0 = untouched) matching `width × height`. */
  readonly mask: Uint8Array;
}

/** Disjoint compact tile set covering all hidden regions without allocating empty canvas gaps between distant items. */
export interface RenderedRedactionTileSet {
  readonly unionRect: HidePrivateRect;
  readonly tiles: readonly RenderedRedactionPatch[];
}

export interface RedactPatchOptions {
  /** Optional explicit seed override (used by deterministic tests); defaults to each region's own random seed. */
  readonly seedOverride?: number;
  /** Optional explicit block size override (used by unit tests). */
  readonly blockSizeOverride?: number;
  /** Optional progress callback (0..1) while rendering multiple regions at full resolution. */
  readonly onProgress?: (fraction: number) => void;
}

/** Generates a fresh unpredictable 32-bit seed for block disorder on every hide action. */
export function freshRedactionSeed(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0]! >>> 0;
  }
  return (((Date.now() & 0xffff_ffff) ^ Math.floor(Math.random() * 0xffff_ffff)) >>> 0) || 1;
}

/** Deterministic PRNG (Mulberry32) used solely on the region seed + block index, never on source pixels. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Computes the coarse block size in target pixels so detail cannot be recovered:
 * - Faces: at most 8 blocks wide.
 * - Lines of writing and number plates: at most 2 blocks high.
 * - Manual boxes and clicked objects: wide strips (aspect >= 2.2) and compact horizontal boxes over short words or
 *   house numbers (`w >= h && h <= 96`) stay at most 2 blocks high AND at most 8 blocks wide; larger portrait boxes
 *   stay at most 8 blocks wide.
 */
export function blockSizeForRegion(rect: HidePrivateRect, kind: HidePrivateKind): number {
  const w = Math.max(1, Math.ceil(rect.w));
  const h = Math.max(1, Math.ceil(rect.h));
  if (kind === 'face') {
    return Math.max(4, Math.ceil(w / 8));
  }
  if (kind === 'text' || kind === 'plate') {
    return Math.max(4, Math.ceil(h / 2));
  }
  if (w / h >= 2.2 || (w >= h && h <= 96)) {
    return Math.max(4, Math.ceil(w / 8), Math.ceil(h / 2));
  }
  return Math.max(4, Math.ceil(w / 8));
}

function clampByte(value: number): number {
  if (value <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round(value);
}

/** Clips a floating rect in document coordinates into integer pixel bounds inside `[0, width) × [0, height)`. */
export function clipRectToBounds(
  rect: HidePrivateRect,
  width: number,
  height: number,
  scaleX = 1,
  scaleY = 1,
): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null {
  const x0 = Math.max(0, Math.min(width, Math.floor(rect.x * scaleX)));
  const y0 = Math.max(0, Math.min(height, Math.floor(rect.y * scaleY)));
  const x1 = Math.max(0, Math.min(width, Math.ceil((rect.x + rect.w) * scaleX)));
  const y1 = Math.max(0, Math.min(height, Math.ceil((rect.y + rect.h) * scaleY)));
  if (x1 <= x0 || y1 <= y0) return null;
  return { x0, y0, x1, y1 };
}

/**
 * Builds a hard binary coverage mask (`0` or `1`) at `(rw × rh)` from an optional region mask, dilating slightly
 * so feathered boundaries never leak original pixels through partial transparency.
 */
function buildRegionHardMask(
  region: HidePrivateRegion,
  rw: number,
  rh: number,
  fullRectX0: number,
  fullRectY0: number,
  fullRectW: number,
  fullRectH: number,
): Uint8Array {
  const out = new Uint8Array(rw * rh);
  const src = region.mask;
  if (!src || src.width < 1 || src.height < 1 || src.alpha.length < src.width * src.height) {
    out.fill(1);
    return out;
  }

  const mw = src.width;
  const mh = src.height;
  const denomW = Math.max(1e-6, fullRectW);
  const denomH = Math.max(1e-6, fullRectH);
  for (let y = 0; y < rh; y += 1) {
    const v = ((fullRectY0 + y + 0.5) / denomH) * mh - 0.5;
    const sy0 = Math.max(0, Math.min(mh - 1, Math.floor(v)));
    const sy1 = Math.min(mh - 1, sy0 + 1);
    const fy = Math.max(0, Math.min(1, v - sy0));
    const row0 = sy0 * mw;
    const row1 = sy1 * mw;
    const dstRow = y * rw;
    for (let x = 0; x < rw; x += 1) {
      const u = ((fullRectX0 + x + 0.5) / denomW) * mw - 0.5;
      const sx0 = Math.max(0, Math.min(mw - 1, Math.floor(u)));
      const sx1 = Math.min(mw - 1, sx0 + 1);
      const fx = Math.max(0, Math.min(1, u - sx0));
      const top = src.alpha[row0 + sx0]! * (1 - fx) + src.alpha[row0 + sx1]! * fx;
      const bot = src.alpha[row1 + sx0]! * (1 - fx) + src.alpha[row1 + sx1]! * fx;
      const alpha = top * (1 - fy) + bot * fy;
      if (alpha >= 64) out[dstRow + x] = 1;
    }
  }

  // Dilate by 1-3 px so soft object/face boundaries are 100% covered with zero original pixel bleed.
  const dilate = Math.max(1, Math.min(3, Math.round(Math.min(rw, rh) * 0.015)));
  const temp = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y += 1) {
    const row = y * rw;
    for (let x = 0; x < rw; x += 1) {
      let on = 0;
      const lx0 = Math.max(0, x - dilate);
      const lx1 = Math.min(rw - 1, x + dilate);
      for (let lx = lx0; lx <= lx1; lx += 1) {
        if (out[row + lx]) { on = 1; break; }
      }
      temp[row + x] = on;
    }
  }
  for (let y = 0; y < rh; y += 1) {
    const ly0 = Math.max(0, y - dilate);
    const ly1 = Math.min(rh - 1, y + dilate);
    const dstRow = y * rw;
    for (let x = 0; x < rw; x += 1) {
      let on = 0;
      for (let ly = ly0; ly <= ly1; ly += 1) {
        if (temp[ly * rw + x]) { on = 1; break; }
      }
      out[dstRow + x] = on;
    }
  }
  return out;
}

/** 3-pass separable box blur over the disordered RGB blocks using shared `boxBlurSeparable` (never reads source pixels). */
function blurDisorderedBlocksRgb(rgb: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const n = width * height;
  const r = Math.max(1, Math.min(radius, Math.max(width, height)));
  const out = new Uint8Array(n * 3);
  const srcPlane = new Float32Array(n);
  for (let c = 0; c < 3; c += 1) {
    for (let i = 0; i < n; i += 1) srcPlane[i] = rgb[i * 3 + c]!;
    let cur = boxBlurSeparable(srcPlane, width, height, r);
    cur = boxBlurSeparable(cur, width, height, r);
    cur = boxBlurSeparable(cur, width, height, r);
    for (let i = 0; i < n; i += 1) out[i * 3 + c] = clampByte(cur[i]!);
  }
  return out;
}

/**
 * Renders one region into the tight output tile `(patchX, patchY, patchW, patchH)`.
 * Source pixels are read ONLY in Stage 1 to compute per-block arithmetic means.
 */
function renderRegionIntoPatch(
  source: RgbaImageBuffer,
  region: HidePrivateRegion,
  style: HidePrivateStyle,
  scaleX: number,
  scaleY: number,
  patchX: number,
  patchY: number,
  patchW: number,
  patchRgba: Uint8Array,
  patchMask: Uint8Array,
  options: RedactPatchOptions,
): void {
  const clipped = clipRectToBounds(region.rect, source.width, source.height, scaleX, scaleY);
  if (!clipped) return;
  const { x0, y0, x1, y1 } = clipped;
  const rw = x1 - x0;
  const rh = y1 - y0;
  const fullLeft = region.rect.x * scaleX;
  const fullTop = region.rect.y * scaleY;
  const fullW = region.rect.w * scaleX;
  const fullH = region.rect.h * scaleY;
  const regMask = buildRegionHardMask(region, rw, rh, x0 - fullLeft, y0 - fullTop, fullW, fullH);

  if (style === 'solid') {
    const [sr, sg, sb, sa] = HIDE_PRIVATE_SOLID_RGBA;
    for (let y = 0; y < rh; y += 1) {
      const mRow = y * rw;
      const pRow = (y0 + y - patchY) * patchW + (x0 - patchX);
      for (let x = 0; x < rw; x += 1) {
        if (!regMask[mRow + x]) continue;
        const pi = pRow + x;
        patchMask[pi] = 255;
        const off = pi * 4;
        patchRgba[off] = sr;
        patchRgba[off + 1] = sg;
        patchRgba[off + 2] = sb;
        patchRgba[off + 3] = sa;
      }
    }
    return;
  }

  // Stage 1: Information bottleneck — reduce each coarse block strictly to its mean RGB.
  const blockSize = options.blockSizeOverride !== undefined
    ? Math.max(1, Math.round(options.blockSizeOverride))
    : blockSizeForRegion({ x: x0, y: y0, w: rw, h: rh }, region.kind);
  const cols = Math.max(1, Math.ceil(rw / blockSize));
  const rows = Math.max(1, Math.ceil(rh / blockSize));
  const blockCount = cols * rows;
  const meanR = new Float64Array(blockCount);
  const meanG = new Float64Array(blockCount);
  const meanB = new Float64Array(blockCount);
  const valid = new Uint8Array(blockCount);

  let fallbackR = 0;
  let fallbackG = 0;
  let fallbackB = 0;
  let fallbackCount = 0;

  for (let by = 0; by < rows; by += 1) {
    const py0 = by * blockSize;
    const py1 = Math.min(rh, py0 + blockSize);
    for (let bx = 0; bx < cols; bx += 1) {
      const px0 = bx * blockSize;
      const px1 = Math.min(rw, px0 + blockSize);
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;
      for (let py = py0; py < py1; py += 1) {
        const mRow = py * rw;
        const sRow = (y0 + py) * source.width + x0;
        for (let px = px0; px < px1; px += 1) {
          if (!regMask[mRow + px]) continue;
          const off = (sRow + px) * 4;
          sumR += source.data[off]!;
          sumG += source.data[off + 1]!;
          sumB += source.data[off + 2]!;
          count += 1;
        }
      }
      const bi = by * cols + bx;
      if (count > 0) {
        meanR[bi] = sumR / count;
        meanG[bi] = sumG / count;
        meanB[bi] = sumB / count;
        valid[bi] = 1;
        fallbackR += meanR[bi]!;
        fallbackG += meanG[bi]!;
        fallbackB += meanB[bi]!;
        fallbackCount += 1;
      }
    }
  }
  if (fallbackCount === 0) return;
  fallbackR /= fallbackCount;
  fallbackG /= fallbackCount;
  fallbackB /= fallbackCount;

  // Fill empty corner cells (outside organic masks) with nearest valid block mean so blur never darkens edges.
  for (let by = 0; by < rows; by += 1) {
    for (let bx = 0; bx < cols; bx += 1) {
      const bi = by * cols + bx;
      if (valid[bi]) continue;
      let bestDist = Infinity;
      let bestIdx = -1;
      for (let ny = 0; ny < rows; ny += 1) {
        for (let nx = 0; nx < cols; nx += 1) {
          const ni = ny * cols + nx;
          if (!valid[ni]) continue;
          const d = (nx - bx) * (nx - bx) + (ny - by) * (ny - by);
          if (d < bestDist) { bestDist = d; bestIdx = ni; }
        }
      }
      if (bestIdx >= 0) {
        meanR[bi] = meanR[bestIdx]!;
        meanG[bi] = meanG[bestIdx]!;
        meanB[bi] = meanB[bestIdx]!;
      } else {
        meanR[bi] = fallbackR;
        meanG[bi] = fallbackG;
        meanB[bi] = fallbackB;
      }
    }
  }

  // Stage 2: Source pixels are no longer read. Add fresh per-block random disorder solely from `(mean*, seed)`.
  const rng = mulberry32(options.seedOverride !== undefined ? options.seedOverride : region.seed);
  const blockR = new Uint8Array(blockCount);
  const blockG = new Uint8Array(blockCount);
  const blockB = new Uint8Array(blockCount);

  for (let by = 0; by < rows; by += 1) {
    for (let bx = 0; bx < cols; bx += 1) {
      const bi = by * cols + bx;
      let r = meanR[bi]!;
      let g = meanG[bi]!;
      let b = meanB[bi]!;

      if (blockCount > 1) {
        const dir = Math.floor(rng() * 4);
        const nx = dir === 0 ? Math.max(0, bx - 1) : dir === 1 ? Math.min(cols - 1, bx + 1) : bx;
        const ny = dir === 2 ? Math.max(0, by - 1) : dir === 3 ? Math.min(rows - 1, by + 1) : by;
        const ni = ny * cols + nx;
        const mix = rng() * 0.14;
        r = r * (1 - mix) + meanR[ni]! * mix;
        g = g * (1 - mix) + meanG[ni]! * mix;
        b = b * (1 - mix) + meanB[ni]! * mix;
      }

      const dl = (rng() * 2 - 1) * 11;
      const dr = (rng() * 2 - 1) * 7;
      const dg = (rng() * 2 - 1) * 7;
      const db = (rng() * 2 - 1) * 7;
      blockR[bi] = clampByte(r + dl + dr);
      blockG[bi] = clampByte(g + dl + dg);
      blockB[bi] = clampByte(b + dl + db);
    }
  }

  // Rasterize disordered blocks into a tight `rw × rh` RGB buffer.
  const gridRgb = new Uint8Array(rw * rh * 3);
  for (let py = 0; py < rh; py += 1) {
    const by = Math.min(rows - 1, Math.floor(py / blockSize));
    const bRow = by * cols;
    const dstRow = py * rw * 3;
    for (let px = 0; px < rw; px += 1) {
      const bi = bRow + Math.min(cols - 1, Math.floor(px / blockSize));
      const dst = dstRow + px * 3;
      gridRgb[dst] = blockR[bi]!;
      gridRgb[dst + 1] = blockG[bi]!;
      gridRgb[dst + 2] = blockB[bi]!;
    }
  }

  // Blur is strictly laid over the disordered blocks, never over the original photo pixels.
  const finalRgb = style === 'blur'
    ? blurDisorderedBlocksRgb(gridRgb, rw, rh, Math.max(2, Math.round(blockSize * 0.85)))
    : gridRgb;

  for (let y = 0; y < rh; y += 1) {
    const mRow = y * rw;
    const gRow = y * rw * 3;
    const pRow = (y0 + y - patchY) * patchW + (x0 - patchX);
    for (let x = 0; x < rw; x += 1) {
      if (!regMask[mRow + x]) continue;
      const pi = pRow + x;
      patchMask[pi] = 255;
      const pOff = pi * 4;
      const gOff = gRow + x * 3;
      patchRgba[pOff] = finalRgb[gOff]!;
      patchRgba[pOff + 1] = finalRgb[gOff + 1]!;
      patchRgba[pOff + 2] = finalRgb[gOff + 2]!;
      patchRgba[pOff + 3] = 255;
    }
  }
}

interface TileCluster {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  readonly indices: number[];
}

/**
 * Renders all `'hidden'` regions into strictly disjoint compact tiles matching `source`'s scale.
 * Avoids allocating a giant dense buffer across empty canvas space when hidden items sit in opposite corners of a
 * 24-megapixel photo.
 */
export function renderHiddenDetailsTiles(
  source: RgbaImageBuffer,
  regions: readonly HidePrivateRegion[],
  style: HidePrivateStyle,
  docWidth = source.width,
  docHeight = source.height,
  options: RedactPatchOptions = {},
): RenderedRedactionTileSet | null {
  const hidden = regions.filter((region) => region.status === 'hidden');
  if (hidden.length === 0 || source.width < 1 || source.height < 1) return null;

  const scaleX = source.width / Math.max(1, docWidth);
  const scaleY = source.height / Math.max(1, docHeight);
  const clusters: TileCluster[] = [];
  let minX = source.width;
  let minY = source.height;
  let maxX = 0;
  let maxY = 0;

  for (let i = 0; i < hidden.length; i += 1) {
    const clipped = clipRectToBounds(hidden[i]!.rect, source.width, source.height, scaleX, scaleY);
    if (!clipped) continue;
    minX = Math.min(minX, clipped.x0);
    minY = Math.min(minY, clipped.y0);
    maxX = Math.max(maxX, clipped.x1);
    maxY = Math.max(maxY, clipped.y1);
    clusters.push({ x0: clipped.x0, y0: clipped.y0, x1: clipped.x1, y1: clipped.y1, indices: [i] });
  }
  if (clusters.length === 0 || maxX <= minX || maxY <= minY) return null;

  // Iteratively merge overlapping or adjacent clusters (<= 16px gap) so output tiles are strictly disjoint.
  const MERGE_GAP = 16;
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < clusters.length; i += 1) {
      const a = clusters[i]!;
      for (let j = i + 1; j < clusters.length; j += 1) {
        const b = clusters[j]!;
        if (
          a.x0 - MERGE_GAP <= b.x1 && a.x1 + MERGE_GAP >= b.x0
          && a.y0 - MERGE_GAP <= b.y1 && a.y1 + MERGE_GAP >= b.y0
        ) {
          a.x0 = Math.min(a.x0, b.x0);
          a.y0 = Math.min(a.y0, b.y0);
          a.x1 = Math.max(a.x1, b.x1);
          a.y1 = Math.max(a.y1, b.y1);
          a.indices.push(...b.indices);
          clusters.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }

  const totalRegions = clusters.reduce((sum, c) => sum + c.indices.length, 0);
  let doneRegions = 0;
  const tiles: RenderedRedactionPatch[] = [];

  for (const cluster of clusters) {
    cluster.indices.sort((a, b) => a - b);
    const width = cluster.x1 - cluster.x0;
    const height = cluster.y1 - cluster.y0;
    const rgba = new Uint8Array(width * height * 4);
    const mask = new Uint8Array(width * height);
    for (const regionIndex of cluster.indices) {
      renderRegionIntoPatch(
        source,
        hidden[regionIndex]!,
        style,
        scaleX,
        scaleY,
        cluster.x0,
        cluster.y0,
        width,
        rgba,
        mask,
        options,
      );
      doneRegions += 1;
      options.onProgress?.(doneRegions / Math.max(1, totalRegions));
    }
    tiles.push({ x: cluster.x0, y: cluster.y0, width, height, rgba, mask });
  }

  return {
    unionRect: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    tiles,
  };
}

/** Assembles a single union-rect RGBA patch from compact tiles (used by fallback uploads and small tests). */
export function assembleTilesToPatch(tileSet: RenderedRedactionTileSet): RenderedRedactionPatch {
  const { unionRect, tiles } = tileSet;
  if (tiles.length === 1) {
    const only = tiles[0]!;
    if (only.x === unionRect.x && only.y === unionRect.y && only.width === unionRect.w && only.height === unionRect.h) {
      return only;
    }
  }
  const rgba = new Uint8Array(unionRect.w * unionRect.h * 4);
  const mask = new Uint8Array(unionRect.w * unionRect.h);
  for (const tile of tiles) {
    const dx = tile.x - unionRect.x;
    const dy = tile.y - unionRect.y;
    for (let y = 0; y < tile.height; y += 1) {
      const dstOffset = (dy + y) * unionRect.w + dx;
      const srcOffset = y * tile.width;
      rgba.set(tile.rgba.subarray(srcOffset * 4, (srcOffset + tile.width) * 4), dstOffset * 4);
      mask.set(tile.mask.subarray(srcOffset, srcOffset + tile.width), dstOffset);
    }
  }
  return { x: unionRect.x, y: unionRect.y, width: unionRect.w, height: unionRect.h, rgba, mask };
}

/**
 * Renders all `'hidden'` regions into a single tight transparent-background RGBA patch matching `source`'s scale.
 * Returns `null` when there are no hidden regions intersecting the image.
 */
export function renderHiddenDetailsPatch(
  source: RgbaImageBuffer,
  regions: readonly HidePrivateRegion[],
  style: HidePrivateStyle,
  docWidth = source.width,
  docHeight = source.height,
  options: RedactPatchOptions = {},
): RenderedRedactionPatch | null {
  const tileSet = renderHiddenDetailsTiles(source, regions, style, docWidth, docHeight, options);
  return tileSet ? assembleTilesToPatch(tileSet) : null;
}

/** Composites hidden regions over a copy of `source` for live preview inside the dialog without giant union buffers. */
export function renderRedactedComposite(
  source: RgbaImageBuffer,
  regions: readonly HidePrivateRegion[],
  style: HidePrivateStyle,
  docWidth = source.width,
  docHeight = source.height,
  options: RedactPatchOptions = {},
): Uint8Array {
  const out = new Uint8Array(source.data);
  const tileSet = renderHiddenDetailsTiles(source, regions, style, docWidth, docHeight, options);
  if (!tileSet) return out;
  for (const tile of tileSet.tiles) {
    for (let y = 0; y < tile.height; y += 1) {
      const srcRow = y * tile.width;
      const dstRow = (tile.y + y) * source.width + tile.x;
      for (let x = 0; x < tile.width; x += 1) {
        if (!tile.mask[srcRow + x]) continue;
        const sOff = (srcRow + x) * 4;
        const dOff = (dstRow + x) * 4;
        out[dOff] = tile.rgba[sOff]!;
        out[dOff + 1] = tile.rgba[sOff + 1]!;
        out[dOff + 2] = tile.rgba[sOff + 2]!;
        out[dOff + 3] = 255;
      }
    }
  }
  return out;
}

/**
 * Extracts crisp closed boundary polylines in document coordinates from a binary/alpha mask (`>= 96`) using
 * grid-boundary edge chaining so organic masks draw clean thin white edges with dark casings in SVG.
 */
export function extractMaskContours(
  alpha: Uint8Array,
  width: number,
  height: number,
  rect: HidePrivateRect,
): HidePrivateContours {
  if (width < 2 || height < 2 || alpha.length < width * height) return [];
  // Downsample huge masks to <= 96px on the long edge so SVG contours stay light and smooth.
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 96));
  const gw = Math.max(2, Math.ceil(width / step));
  const gh = Math.max(2, Math.ceil(height / step));
  const grid = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y += 1) {
    const sy = Math.min(height - 1, y * step);
    for (let x = 0; x < gw; x += 1) {
      const sx = Math.min(width - 1, x * step);
      grid[y * gw + x] = alpha[sy * width + sx]! >= 96 ? 1 : 0;
    }
  }

  const adj = new Map<number, number[]>();
  const key = (x: number, y: number) => y * (gw + 1) + x;
  const pushEdge = (ax: number, ay: number, bx: number, by: number) => {
    const from = key(ax, ay);
    const to = key(bx, by);
    const list = adj.get(from);
    if (list) list.push(to);
    else adj.set(from, [to]);
  };
  const at = (x: number, y: number) => (x >= 0 && x < gw && y >= 0 && y < gh ? grid[y * gw + x]! : 0);

  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) pushEdge(x, y, x + 1, y);
      if (!at(x + 1, y)) pushEdge(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) pushEdge(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) pushEdge(x, y + 1, x, y);
    }
  }

  const loops: HidePrivatePoint[][] = [];
  const scaleX = rect.w / gw;
  const scaleY = rect.h / gh;
  while (adj.size > 0) {
    const startEntry = adj.entries().next().value;
    if (!startEntry) break;
    const [startKey] = startEntry;
    const chain: HidePrivatePoint[] = [];
    let cur = startKey;
    let guard = 0;
    while (guard < (gw + 1) * (gh + 1) * 4) {
      guard += 1;
      const nextList = adj.get(cur);
      if (!nextList || nextList.length === 0) break;
      const next = nextList.pop()!;
      if (nextList.length === 0) adj.delete(cur);
      const gx = cur % (gw + 1);
      const gy = (cur - gx) / (gw + 1);
      chain.push({ x: rect.x + gx * scaleX, y: rect.y + gy * scaleY });
      cur = next;
      if (cur === startKey) break;
    }
    if (chain.length < 3) continue;
    const simplified: HidePrivatePoint[] = [];
    const len = chain.length;
    for (let i = 0; i < len; i += 1) {
      const prev = chain[(i - 1 + len) % len]!;
      const curr = chain[i]!;
      const next = chain[(i + 1) % len]!;
      const cross = (curr.x - prev.x) * (next.y - prev.y) - (curr.y - prev.y) * (next.x - curr.x);
      if (Math.abs(cross) > 1e-4) simplified.push(curr);
    }
    if (simplified.length >= 3) loops.push(simplified);
  }
  return loops;
}
