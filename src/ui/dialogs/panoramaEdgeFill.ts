/**
 * On-device fill for ragged panorama borders, reusing the editor's lazy `selectionFill.worker`
 * (PatchMatch/WASM texture + smooth fill) with no network calls (`idea` omitted).
 */

import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/textureFill';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

const FILL_PROXY_MAX_EDGE = 1200;
const EMPTY_TILE_MAX_EDGE = 768;

interface TileRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface RetainedBorderTile extends TileRect {
  readonly rgba: Uint8Array;
}

/** Counts transparent (`alpha < 250`) border pixels in an RGBA buffer. */
export function countTransparentPixels(rgba: Uint8Array | Uint8ClampedArray): number {
  let empty = 0;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i]! < 250) empty += 1;
  }
  return empty;
}

/** Builds the fill state map (`FILL_HOLE` on empty pixels + 1-px fringe cleanup) and transfers it to the fill worker. */
export async function fillPanoramaBorderRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<Uint8Array> {
  if (countTransparentPixels(rgba) === 0) return rgba;
  const n = width * height;
  const rawEmpty = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (rgba[i * 4 + 3]! < 250) rawEmpty[i] = 1;
  }
  // Grow hole by 1 px into immediate border pixels so antialiased fringe never bleeds into the synthesized fill.
  const state = new Uint8Array(new ArrayBuffer(n));
  const pixels = new Uint8ClampedArray(new ArrayBuffer(n * 4));
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const isHole = rawEmpty[i] === 1
        || (x > 0 && rawEmpty[i - 1] === 1)
        || (x + 1 < width && rawEmpty[i + 1] === 1)
        || (y > 0 && rawEmpty[i - width] === 1)
        || (y + 1 < height && rawEmpty[i + width] === 1);
      const p = i * 4;
      if (isHole) {
        state[i] = FILL_HOLE;
      } else {
        state[i] = FILL_KNOWN;
        pixels[p] = rgba[p]!;
        pixels[p + 1] = rgba[p + 1]!;
        pixels[p + 2] = rgba[p + 2]!;
        pixels[p + 3] = 255;
      }
    }
  }

  const { createSelectionFillWorker, runSelectionFillWorker } = await import('@/ui/canvas/pixelOps/selectionFillWorkerFactory');
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const outcome = await runSelectionFillWorker(
    createSelectionFillWorker,
    { kind: 'texture', region: { x: 0, y: 0, w: width, h: height }, pixels, state },
    { signal, onProgress },
  );
  if (outcome.kind === 'cancelled') throw new DOMException('Cancelled', 'AbortError');
  if (outcome.kind !== 'ok') throw new Error(outcome.reason || 'Could not fill the panorama border.');

  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    if (rawEmpty[i] === 1) {
      const a = rgba[p + 3]!;
      if (a > 0) {
        const alpha = a / 255;
        const inv = 1 - alpha;
        out[p] = Math.round(rgba[p]! * alpha + outcome.pixels[p]! * inv);
        out[p + 1] = Math.round(rgba[p + 1]! * alpha + outcome.pixels[p + 1]! * inv);
        out[p + 2] = Math.round(rgba[p + 2]! * alpha + outcome.pixels[p + 2]! * inv);
      } else {
        out[p] = outcome.pixels[p]!;
        out[p + 1] = outcome.pixels[p + 1]!;
        out[p + 2] = outcome.pixels[p + 2]!;
      }
      out[p + 3] = 255;
    } else {
      out[p] = rgba[p]!;
      out[p + 1] = rgba[p + 1]!;
      out[p + 2] = rgba[p + 2]!;
      out[p + 3] = rgba[p + 3]!;
    }
  }
  return out;
}

/** Computes disjoint empty tile rectangles not covered by any streamed panorama tile. */
function findMissingRects(width: number, height: number, seenRects: readonly TileRect[]): TileRect[] {
  const xSet = new Set<number>([0, width]);
  const ySet = new Set<number>([0, height]);
  for (const r of seenRects) {
    xSet.add(r.x);
    xSet.add(r.x + r.w);
    ySet.add(r.y);
    ySet.add(r.y + r.h);
  }
  const xs = [...xSet].sort((a, b) => a - b);
  const ys = [...ySet].sort((a, b) => a - b);
  const missing: TileRect[] = [];
  for (let iy = 0; iy + 1 < ys.length; iy += 1) {
    const y0 = ys[iy]!;
    const y1 = ys[iy + 1]!;
    if (y1 <= y0) continue;
    for (let ix = 0; ix + 1 < xs.length; ix += 1) {
      const x0 = xs[ix]!;
      const x1 = xs[ix + 1]!;
      if (x1 <= x0) continue;
      const covered = seenRects.some((r) => x0 >= r.x && x1 <= r.x + r.w && y0 >= r.y && y1 <= r.y + r.h);
      if (covered) continue;
      for (let ty = y0; ty < y1; ty += EMPTY_TILE_MAX_EDGE) {
        const th = Math.min(EMPTY_TILE_MAX_EDGE, y1 - ty);
        for (let tx = x0; tx < x1; tx += EMPTY_TILE_MAX_EDGE) {
          const tw = Math.min(EMPTY_TILE_MAX_EDGE, x1 - tx);
          missing.push({ x: tx, y: ty, w: tw, h: th });
        }
      }
    }
  }
  return missing;
}

/**
 * Accumulates a compact proxy + only the streamed tiles that contain empty border pixels (opaque interior tiles are
 * uploaded straight to the GPU and discarded), then fills only border tiles on-device and uploads them directly with
 * sRGB->linear replacement — zero full-layer GPU backup and zero interior pixel re-uploads.
 */
export interface PanoramaBorderCollector {
  /** Records a tile; returns `true` when the tile has empty border pixels and its upload is deferred until fill completes. */
  readonly recordTile: (tile: TileRect, rgba: Uint8Array) => boolean;
  readonly hasEmptyBorder: () => boolean;
  readonly fillIntoLayer: (
    bridge: LayerResourceBridge,
    layerId: string,
    signal: AbortSignal,
    onProgress?: (fraction: number) => void,
  ) => Promise<void>;
}

export function createPanoramaBorderCollector(width: number, height: number): PanoramaBorderCollector {
  const scale = Math.min(1, FILL_PROXY_MAX_EDGE / Math.max(width, height));
  const pw = Math.max(16, Math.round(width * scale));
  const ph = Math.max(16, Math.round(height * scale));
  const proxy = new Uint8Array(pw * ph * 4);
  const seenRects: TileRect[] = [];
  const partialTiles: RetainedBorderTile[] = [];
  let coveredArea = 0;

  return {
    recordTile({ h, w, x, y }, rgba) {
      seenRects.push({ x, y, w, h });
      coveredArea += w * h;
      // Sample proxy pixels falling inside this tile.
      const py0 = Math.max(0, Math.floor((y * ph) / height));
      const py1 = Math.min(ph, Math.ceil(((y + h) * ph) / height));
      const px0 = Math.max(0, Math.floor((x * pw) / width));
      const px1 = Math.min(pw, Math.ceil(((x + w) * pw) / width));
      for (let py = py0; py < py1; py += 1) {
        const fy = Math.min(height - 1, Math.floor(((py + 0.5) * height) / ph));
        if (fy < y || fy >= y + h) continue;
        const ty = fy - y;
        for (let px = px0; px < px1; px += 1) {
          const fx = Math.min(width - 1, Math.floor(((px + 0.5) * width) / pw));
          if (fx < x || fx >= x + w) continue;
          const sp = (ty * w + (fx - x)) * 4;
          const dp = (py * pw + px) * 4;
          proxy[dp] = rgba[sp]!;
          proxy[dp + 1] = rgba[sp + 1]!;
          proxy[dp + 2] = rgba[sp + 2]!;
          proxy[dp + 3] = rgba[sp + 3]!;
        }
      }
      for (let i = 3; i < rgba.length; i += 4) {
        if (rgba[i]! < 250) {
          partialTiles.push({ x, y, w, h, rgba });
          return true;
        }
      }
      return false;
    },
    hasEmptyBorder: () => partialTiles.length > 0 || coveredArea < width * height,
    async fillIntoLayer(bridge, layerId, signal, onProgress) {
      if (partialTiles.length === 0 && coveredArea >= width * height) return;
      const filledProxy = await fillPanoramaBorderRgba(proxy, pw, ph, signal, onProgress);
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

      const missingRects = coveredArea < width * height ? findMissingRects(width, height, seenRects) : [];
      const sampleRowParams = (fy: number) => {
        const v = Math.min(ph - 1, Math.max(0, ((fy + 0.5) * ph) / height - 0.5));
        const y0 = Math.floor(v);
        return { y0, y1: Math.min(ph - 1, y0 + 1), dy: v - y0 };
      };
      const fillPixel = (dst: Uint8Array, dp: number, fx: number, y0: number, y1: number, dy: number, blendAlpha: number) => {
        const u = Math.min(pw - 1, Math.max(0, ((fx + 0.5) * pw) / width - 0.5));
        const x0 = Math.floor(u);
        const x1 = Math.min(pw - 1, x0 + 1);
        const dx = u - x0;
        const i00 = (y0 * pw + x0) * 4;
        const i10 = (y0 * pw + x1) * 4;
        const i01 = (y1 * pw + x0) * 4;
        const i11 = (y1 * pw + x1) * 4;
        const w00 = (1 - dx) * (1 - dy);
        const w10 = dx * (1 - dy);
        const w01 = (1 - dx) * dy;
        const w11 = dx * dy;
        const r = filledProxy[i00]! * w00 + filledProxy[i10]! * w10 + filledProxy[i01]! * w01 + filledProxy[i11]! * w11;
        const g = filledProxy[i00 + 1]! * w00 + filledProxy[i10 + 1]! * w10 + filledProxy[i01 + 1]! * w01 + filledProxy[i11 + 1]! * w11;
        const b = filledProxy[i00 + 2]! * w00 + filledProxy[i10 + 2]! * w10 + filledProxy[i01 + 2]! * w01 + filledProxy[i11 + 2]! * w11;
        if (blendAlpha > 0) {
          const alpha = blendAlpha / 255;
          const inv = 1 - alpha;
          dst[dp] = Math.round(dst[dp]! * alpha + r * inv);
          dst[dp + 1] = Math.round(dst[dp + 1]! * alpha + g * inv);
          dst[dp + 2] = Math.round(dst[dp + 2]! * alpha + b * inv);
        } else {
          dst[dp] = Math.round(r);
          dst[dp + 1] = Math.round(g);
          dst[dp + 2] = Math.round(b);
        }
        dst[dp + 3] = 255;
      };

      const yieldStep = () => new Promise<void>((resolve, reject) => {
        if (signal.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return; }
        const onAbort = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, 0);
        signal.addEventListener('abort', onAbort, { once: true });
      });

      try {
        for (const tile of partialTiles) {
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          const { h, rgba, w, x, y } = tile;
          for (let ty = 0; ty < h; ty += 1) {
            const { dy, y0, y1 } = sampleRowParams(y + ty);
            const row = ty * w;
            for (let tx = 0; tx < w; tx += 1) {
              const dp = (row + tx) * 4;
              const a = rgba[dp + 3]!;
              if (a < 250) fillPixel(rgba, dp, x + tx, y0, y1, dy, a);
            }
          }
          // Replace-mode upload runs `replaceImageProgram` (sRGB -> linear RGBA16F) with zero GPU backup duplication.
          const ok = bridge.applyImageRegion?.(layerId, 'layer', layerId, width, height, { x, y, w, h }, rgba, 1, true, 'srgb');
          if (!ok) throw new Error('Could not fill the panorama border.');
          await yieldStep();
        }
        for (const rect of missingRects) {
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          const { h, w, x, y } = rect;
          const patch = new Uint8Array(w * h * 4);
          for (let ty = 0; ty < h; ty += 1) {
            const { dy, y0, y1 } = sampleRowParams(y + ty);
            const row = ty * w;
            for (let tx = 0; tx < w; tx += 1) {
              fillPixel(patch, (row + tx) * 4, x + tx, y0, y1, dy, 0);
            }
          }
          const ok = bridge.applyImageRegion?.(layerId, 'layer', layerId, width, height, rect, patch, 1, true, 'srgb');
          if (!ok) throw new Error('Could not fill the panorama border.');
          await yieldStep();
        }
      } finally {
        partialTiles.length = 0;
      }
    },
  };
}
