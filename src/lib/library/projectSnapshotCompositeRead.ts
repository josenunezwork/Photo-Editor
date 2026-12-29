/**
 * Worker-safe read-only loader for a stored project snapshot's fitted composite.
 *
 * Extracted from `projectDocuments.ts` so `projectThumbnail.worker` can read a
 * snapshot composite on cache miss without statically importing `projectDocuments`,
 * `AutomationRoot`, `editor-core`, or any DOM/UI code. On the page,
 * `projectDocuments.ts` calls this same reader after awaiting its mutation queue
 * and supplies its off-thread resource decoder callback.
 */

import type { PixelBuffer } from '@/lib/export/exportFormats';
import { downsamplePixelBuffer, fittedDimensionsForEdge } from '@/lib/image/downsamplePixelBuffer';
import {
  decodeRecoveryPixelResource,
  expandMask8ToRgba8,
  type DecodedRecoveryPixelResource,
  type DecodeRecoveryPixelResourceInput,
  type RecoveryPixelResourceFormat,
} from '@/lib/platform/recoveryResourceCodec';
import { IndexedDbTileStore } from '@/lib/platform/tileStore';

/** The second, durable tile database — never purged by crash recovery. */
export const PROJECT_SNAPSHOT_TILE_DATABASE = 'gimpshop-library-tiles';

/** Reserved resource id for the flattened full-document raster. */
export const PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID = '__composite__';

export interface FittedCompositeResult {
  readonly pixels: PixelBuffer;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
}

export interface ProjectSnapshotResourceCache {
  take(contentHash: string): PixelBuffer | undefined;
  remember(contentHash: string, pixels: PixelBuffer): void;
}

export interface SnapshotCompositeResourceRef {
  readonly contentHash: string;
  readonly format: RecoveryPixelResourceFormat;
  readonly width: number;
  readonly height: number;
  readonly byteLength?: number;
}

interface SnapshotCompositePayload {
  readonly resourceRefs?: Readonly<Record<string, unknown>>;
}

export interface LoadSnapshotFittedCompositeOptions {
  readonly store?: IndexedDbTileStore;
  readonly cache?: ProjectSnapshotResourceCache;
  readonly decodeResource?: (
    stored: DecodeRecoveryPixelResourceInput,
  ) => Promise<DecodedRecoveryPixelResource | null>;
}

const defaultReadStore = new IndexedDbTileStore({
  databaseName: PROJECT_SNAPSHOT_TILE_DATABASE,
  reuseConnection: true,
});

function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function isValidSnapshotCompositeResourceRef(
  value: unknown,
): value is SnapshotCompositeResourceRef {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<SnapshotCompositeResourceRef>;
  return typeof candidate.contentHash === 'string'
    && candidate.contentHash.length > 0
    && (candidate.format === 'rgba8' || candidate.format === 'mask8')
    && typeof candidate.width === 'number'
    && Number.isSafeInteger(candidate.width)
    && candidate.width > 0
    && typeof candidate.height === 'number'
    && Number.isSafeInteger(candidate.height)
    && candidate.height > 0;
}

/**
 * Streams a snapshot's saved composite into a display-resolution buffer (`<= maxEdge`
 * on the long side) without allocating a full-resolution RGBA8 buffer for large
 * legacy-tiled photographs, and decodes CAS composites through the optional
 * `decodeResource` callback (falling back to the local codec inside a worker).
 */
export async function loadSnapshotFittedComposite(
  tileDocumentId: string,
  maxEdge: number,
  options: LoadSnapshotFittedCompositeOptions = {},
): Promise<FittedCompositeResult | null> {
  if (!idbAvailable()) {
    return null;
  }

  const store = options.store ?? defaultReadStore;
  const cache = options.cache;

  try {
    const record = await store.loadDocument<SnapshotCompositePayload>(tileDocumentId);
    if (record?.payload?.resourceRefs !== undefined) {
      const ref = record.payload.resourceRefs[PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID];
      if (!isValidSnapshotCompositeResourceRef(ref)) {
        return null;
      }
      // Resolve the live manifest even on a cache hit; a tile ID by itself can refer to a refreshed snapshot.
      const cached = cache?.take(ref.contentHash);
      let composite: PixelBuffer | null = null;
      if (cached?.width === ref.width && cached.height === ref.height) {
        composite = cached;
        cache?.remember(ref.contentHash, composite);
      } else {
        const loaded = await store.loadCasResource(ref.contentHash);
        if (!loaded || loaded.format !== ref.format || loaded.width !== ref.width || loaded.height !== ref.height) {
          return null;
        }
        const decoded = options.decodeResource
          ? await options.decodeResource(loaded)
          : decodeRecoveryPixelResource(loaded);
        if (!decoded) {
          store.markResourceCorrupt(ref.contentHash);
          return null;
        }
        store.markResourceVerified(ref.contentHash);
        const rgba = decoded.format === 'mask8' ? expandMask8ToRgba8(decoded.data) : decoded.data;
        composite = { width: decoded.width, height: decoded.height, data: rgba };
        cache?.remember(ref.contentHash, composite);
      }
      return {
        pixels: downsamplePixelBuffer(composite, maxEdge),
        sourceWidth: composite.width,
        sourceHeight: composite.height,
      };
    }

    let output = null as PixelBuffer | null;
    let accR = null as Uint32Array | null;
    let accG = null as Uint32Array | null;
    let accB = null as Uint32Array | null;
    let accA = null as Uint32Array | null;
    let accSamples = null as Uint32Array | null;
    let xMap = null as Uint16Array | null;
    let dstW = 0;
    let dstH = 0;
    let directPixels = null as Uint8Array | null;

    const meta = await store.scanLayerTiles(
      tileDocumentId,
      PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
      ({ width, height, tileSize }) => {
        const safeTileSize = Math.max(1, Math.floor(tileSize));
        const target = fittedDimensionsForEdge(width, height, maxEdge);
        dstW = target.width;
        dstH = target.height;
        if (dstW === width && dstH === height) {
          directPixels = new Uint8Array(width * height * 4);
          return (tile) => {
            const originX = tile.column * safeTileSize;
            const originY = tile.row * safeTileSize;
            for (let row = 0; row < tile.height && originY + row < height; row += 1) {
              const copyWidth = Math.min(tile.width, width - originX);
              if (copyWidth <= 0) continue;
              const srcStart = row * tile.width * 4;
              const dstStart = ((originY + row) * width + originX) * 4;
              directPixels!.set(tile.data.subarray(srcStart, srcStart + copyWidth * 4), dstStart);
            }
          };
        }

        const dstCount = dstW * dstH;
        accR = new Uint32Array(dstCount);
        accG = new Uint32Array(dstCount);
        accB = new Uint32Array(dstCount);
        accA = new Uint32Array(dstCount);
        accSamples = new Uint32Array(dstCount);
        xMap = new Uint16Array(width);
        for (let sx = 0; sx < width; sx += 1) {
          xMap[sx] = Math.min(dstW - 1, Math.floor((sx * dstW) / width));
        }
        return (tile) => {
          const originX = tile.column * safeTileSize;
          const originY = tile.row * safeTileSize;
          const tileData = tile.data;
          for (let row = 0; row < tile.height && originY + row < height; row += 1) {
            const sy = originY + row;
            const dyOffset = Math.min(dstH - 1, Math.floor((sy * dstH) / height)) * dstW;
            const copyWidth = Math.min(tile.width, width - originX);
            let srcOffset = row * tile.width * 4;
            for (let col = 0; col < copyWidth; col += 1) {
              const dstIdx = dyOffset + xMap![originX + col]!;
              const a = tileData[srcOffset + 3]!;
              if (a > 0) {
                accR![dstIdx] = accR![dstIdx]! + tileData[srcOffset]! * a;
                accG![dstIdx] = accG![dstIdx]! + tileData[srcOffset + 1]! * a;
                accB![dstIdx] = accB![dstIdx]! + tileData[srcOffset + 2]! * a;
                accA![dstIdx] = accA![dstIdx]! + a;
              }
              accSamples![dstIdx] = accSamples![dstIdx]! + 1;
              srcOffset += 4;
            }
          }
        };
      },
    );

    if (!meta) {
      return null;
    }

    if (directPixels) {
      output = { width: dstW, height: dstH, data: directPixels };
    } else if (accR && accG && accB && accA && accSamples) {
      const rArr = accR;
      const gArr = accG;
      const bArr = accB;
      const aArr = accA;
      const sArr = accSamples;
      const dstCount = dstW * dstH;
      const out = new Uint8Array(dstCount * 4);
      for (let index = 0; index < dstCount; index += 1) {
        const totalA = aArr[index]!;
        const samples = sArr[index]!;
        if (totalA === 0 || samples === 0) continue;
        const outOffset = index * 4;
        out[outOffset] = Math.round(rArr[index]! / totalA);
        out[outOffset + 1] = Math.round(gArr[index]! / totalA);
        out[outOffset + 2] = Math.round(bArr[index]! / totalA);
        out[outOffset + 3] = Math.round(totalA / samples);
      }
      output = { width: dstW, height: dstH, data: out };
    }

    return output
      ? { pixels: output, sourceWidth: meta.width, sourceHeight: meta.height }
      : null;
  } catch {
    return null;
  }
}
