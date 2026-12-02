import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { sliceDestinationRoi } from './detailTransfer';
import type { PixelRect, Raster } from './layerProgramTypes';
import { padPixelRect } from './nativeRoiExecution';
import { GENERAL_IMAGE_LIMITS } from './types';

const TILE_OVERLAP = 64;
const TILE_CONTEXT = 64;
const TILE_CORE = 1024;

export function layerSourceNeedsTiles(source: Pick<Raster, 'width' | 'height'>, assetCount: number): boolean {
  const pixels = source.width * source.height;
  return pixels > GENERAL_IMAGE_LIMITS.maxPixels || pixels * assetCount > GENERAL_IMAGE_LIMITS.maxTotalPixels;
}

export function sliceLayerSourceMask(mask: Uint8Array, width: number, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const start = (roi.y + y) * width + roi.x;
    out.set(mask.subarray(start, start + roi.width), y * roi.width);
  }
  return out;
}

/** Each internal boundary shares one 64-pixel cosine ramp; context sits beyond the ramp. */
function tileWeight(pixel: number, start: number, end: number, boundStart: number, boundEnd: number): number {
  const half = TILE_OVERLAP / 2;
  if (start > boundStart && pixel < start + half) {
    return (1 - Math.cos(Math.PI * (pixel - start + half + 0.5) / TILE_OVERLAP)) / 2;
  }
  if (end < boundEnd && pixel >= end - half) {
    return (1 + Math.cos(Math.PI * (pixel - end + half + 0.5) / TILE_OVERLAP)) / 2;
  }
  return 1;
}

export async function renderFeatheredSourceTiles(
  source: Raster,
  alpha: Uint8Array,
  run: (source: Raster, roi: PixelRect) => Promise<Raster>,
  signal: AbortSignal,
  context = TILE_CONTEXT,
): Promise<{ raster: Raster; tiles: number }> {
  if (alpha.length !== source.width * source.height) throw new RangeError('Tile write mask dimensions are invalid.');
  const bounds = alphaBoundingBox(alpha, source);
  if (!bounds) return { raster: source, tiles: 0 };
  const data = source.data.slice();
  const { width } = source;
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const half = TILE_OVERLAP / 2;
  const bandHeight = Math.min(bounds.height, TILE_CORE + TILE_OVERLAP);
  // Retain only the rows a later tile can still contribute to. The global image needs no float copy.
  const sum = new Float32Array(bounds.width * bandHeight * 3);
  let tiles = 0;
  for (let y = bounds.y; y < bottom; y += TILE_CORE) {
    const endY = Math.min(bottom, y + TILE_CORE);
    const y0 = Math.max(bounds.y, y - half);
    const y1 = Math.min(bottom, endY + half);
    for (let x = bounds.x; x < right; x += TILE_CORE) {
      signal.throwIfAborted();
      const endX = Math.min(right, x + TILE_CORE);
      const x0 = Math.max(bounds.x, x - half);
      const x1 = Math.min(right, endX + half);
      let active = false;
      for (let row = y0; row < y1 && !active; row++) {
        active = alpha.subarray(row * width + x0, row * width + x1).some(Boolean);
      }
      if (!active) continue;
      const win = padPixelRect({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, source, context);
      const rendered = await run({ width: win.width, height: win.height, data: sliceDestinationRoi(source, win) }, win);
      signal.throwIfAborted();
      if (rendered.width !== win.width || rendered.height !== win.height || rendered.data.length !== win.width * win.height * 4) {
        throw new RangeError('Helper returned a tile on a different grid.');
      }
      tiles++;
      for (let row = y0; row < y1; row++) {
        const weightY = tileWeight(row, y, endY, bounds.y, bottom);
        for (let col = x0; col < x1; col++) {
          if (!alpha[row * width + col]) continue;
          const weight = weightY * tileWeight(col, x, endX, bounds.x, right);
          const from = ((row - win.y) * win.width + col - win.x) * 4;
          const to = (((row - bounds.y) % bandHeight) * bounds.width + col - bounds.x) * 3;
          for (let c = 0; c < 3; c++) sum[to + c] += SRGB8_TO_LINEAR[rendered.data[from + c]!]! * weight;
        }
      }
    }
    const flushTo = endY === bottom ? bottom : endY - half;
    for (let row = y0; row < flushTo; row++) {
      for (let col = bounds.x; col < right; col++) {
        const pixel = row * width + col;
        if (!alpha[pixel]) continue;
        const from = (((row - bounds.y) % bandHeight) * bounds.width + col - bounds.x) * 3;
        for (let c = 0; c < 3; c++) {
          data[pixel * 4 + c] = encodeLinear(sum[from + c]!);
          sum[from + c] = 0;
        }
      }
    }
  }
  return { raster: { ...source, data }, tiles };
}
