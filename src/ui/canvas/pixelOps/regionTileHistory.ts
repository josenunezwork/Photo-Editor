/**
 * Byte-bounded raster history for *region-scoped* destructive edits (IMP17 C).
 *
 * The shipped brush path already retains 256 px CPU tile pairs instead of two
 * full-layer GPU snapshots. Every other completed raster gesture (clone/heal,
 * blur/sharpen, smudge, bucket and selection fills) still pinned two full-layer
 * RGBA16F textures per gesture — `width * height * 8 * 2` bytes of VRAM, which
 * gives a 24 MP document an undo depth of one and produces a single 384 MB
 * command that trips the 512 MiB per-tab session gate.
 *
 * This module is the pure, GPU-free core those call sites share:
 *   - deriving a dirty rect from a coverage buffer,
 *   - deciding whether the tile path is actually cheaper than the full-layer
 *     pair (a tile pair is 32 B/px of CPU against 16 B/px of GPU, so a
 *     near-full-layer edit must keep the full-layer fallback),
 *   - capturing and pruning the before/after pair behind a fail-closed port.
 *
 * Nothing here touches WebGL: callers inject `captureTiles`, which is the
 * compositor's checked `captureDrawableTiles` seam.
 */

import {
  RASTER_HISTORY_TILE_SIZE,
  pruneIdenticalRawTextureTilePairs,
  rawTextureTilesByteLength,
  rawTextureTilesEqual,
  tileRectsForDirtyRect,
  type RawTextureTileSnapshot,
} from '@/engine/gl/rasterTileRects';
import type { CommandSpillController } from '@/state/history';

import { loadRegionTileCodec, regionTileCodecIfLoaded, type RegionTileCodec } from './regionTileCodec';
import { rawTileDataIsUniform, rawTilePixelStrideBytes } from './regionTileUniform';
import {
  createRegionTileSpillId,
  deleteRegionTileSpillRecord,
  isRegionTileSpillAvailable,
  readRegionTileSpillRecord,
  writeRegionTileSpillRecord,
} from './regionTileSpillStore';

/** An axis-aligned sub-rectangle in drawable (top-left origin) pixel space. */
export interface PixelRegionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TileCaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Bytes a completed gesture costs when it retains two full-layer snapshots:
 * RGBA16F is 8 B/px on the GPU, and the command pins both a "before" and an
 * "after" copy. This is the pre-IMP17 estimate every converted site used.
 */
export function fullLayerHistoryBytes(width: number, height: number): number {
  return width * height * 8 * 2;
}

/** Clamps `rect` to a `width` × `height` drawable; `null` when nothing survives. */
export function clampRegionRect(rect: PixelRegionRect, width: number, height: number): PixelRegionRect | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return null;
  }

  const left = Math.max(0, Math.floor(rect.x));
  const top = Math.max(0, Math.floor(rect.y));
  const right = Math.min(width, Math.ceil(rect.x + rect.w));
  const bottom = Math.min(height, Math.ceil(rect.y + rect.h));

  if (right <= left || bottom <= top) {
    return null;
  }

  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Bounding box of the non-zero entries of a grayscale RGBA coverage buffer
 * (the `coverageToTextureBytes` encoding: alpha is always 255, so only the red
 * channel carries coverage). Returns `null` for an all-zero buffer.
 */
export function coverageBytesDirtyRect(coverage: Uint8Array, width: number, height: number): PixelRegionRect | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0
    || coverage.length < width * height * 4) {
    return null;
  }

  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * width * 4;
    let rowHit = false;

    for (let x = 0; x < width; x += 1) {
      if ((coverage[rowStart + x * 4] ?? 0) === 0) {
        continue;
      }

      rowHit = true;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    }

    if (rowHit) {
      if (y < y0) y0 = y;
      y1 = y;
    }
  }

  return x1 < x0 || y1 < y0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Tile-grid rectangles covering `rect`, clamped to the drawable. */
export function regionTileRects(
  rect: PixelRegionRect,
  width: number,
  height: number,
  tileSize = RASTER_HISTORY_TILE_SIZE,
): TileCaptureRect[] {
  return tileRectsForDirtyRect(rect, width, height, tileSize);
}

/** Total pixel area a tile-rect list covers. */
export function tileRectsArea(rects: readonly TileCaptureRect[]): number {
  return rects.reduce((total, rect) => total + rect.width * rect.height, 0);
}

/**
 * Layer tiles retain two RGBA float32 readbacks (32 B/px) on the CPU while the
 * full-layer fallback pins two RGBA16F textures at 16 B/px total, so a layer
 * tile diff is cheaper below half the drawable area. Mask tiles are 1-channel
 * 8-bit compressed payloads (at most 2 B/px even before compression) against
 * an RGBA8 backup pair of 8 B/px total (billed here at the layer figure), so
 * mask tile diffs are always cheaper.
 */
export function regionTilesAreCheaper(
  rects: readonly TileCaptureRect[],
  width: number,
  height: number,
  kind: CompatibleRegionTileTarget['kind'] = 'layer',
): boolean {
  if (rects.length === 0) {
    return false;
  }

  const bytesPerPixel = kind === 'mask' ? 2 : 32;
  return tileRectsArea(rects) * bytesPerPixel < fullLayerHistoryBytes(width, height);
}

/** Extracts the `rect` sub-region of a full-drawable RGBA8 buffer, tightly packed. */
export function imagePixelsRegion(pixels: Uint8Array, width: number, rect: PixelRegionRect): Uint8Array {
  const region = new Uint8Array(rect.w * rect.h * 4);

  for (let row = 0; row < rect.h; row += 1) {
    const sourceStart = ((rect.y + row) * width + rect.x) * 4;
    region.set(pixels.subarray(sourceStart, sourceStart + rect.w * 4), row * rect.w * 4);
  }

  return region;
}

export interface RegionTileDiff {
  before: RawTextureTileSnapshot[];
  after: RawTextureTileSnapshot[];
  /** Retained CPU bytes for the pair — what the history command reports. */
  bytes: number;
  /** Optional pre-packed entries carried from planning so commit does not re-pack. */
  readonly packed?: {
    readonly before: readonly RetainedTileEntry[];
    readonly after: readonly RetainedTileEntry[];
  };
}

export interface CompatibleRegionTileTarget {
  readonly layerId: string;
  readonly kind: 'layer' | 'mask';
}

export interface CompatibleRegionTileRestorePorts {
  restoreDrawableTilesChecked?: (
    layerId: string,
    kind: CompatibleRegionTileTarget['kind'],
    desired: readonly RawTextureTileSnapshot[],
    expectedCurrent: readonly RawTextureTileSnapshot[],
  ) => void;
}

/** Also undoes the step on a copy of its layer, which leaves the photo and this record as they are. */
export interface PaintedStepSpill extends CommandSpillController {
  readonly target: CompatibleRegionTileTarget;
  readonly undoOnCopy: (copyId: string, ports: CompatibleRegionTileRestorePorts) => void;
}

export interface CompatibleRegionTileDiffCommandParts {
  dispose: () => void;
  memoryBytes: number;
  redo: () => void;
  spill: CommandSpillController;
  undo: () => void;
}

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

export type RetainedTileEntry =
  | { readonly kind: 'raw'; readonly tile: RawTextureTileSnapshot }
  | {
      readonly kind: 'compressed-mask';
      readonly role: RawTextureTileSnapshot['role'];
      readonly storage: 'rgba8';
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly glY: number;
      readonly encoding: 'mask8-deflate' | 'mask8-raw' | 'solid-mask8' | 'rgba8-deflate' | 'rgba8-raw';
      readonly payload: Uint8Array;
      /** Set once a deflate attempt did not shrink a raw payload, so no later pass retries it. */
      readonly incompressible?: true;
    };

/** Longest stretch of synchronous deflate work before compaction yields to the event loop. */
const COMPACT_SLICE_MS = 8;
/** Quiet time after commit (or hydrate) before resident mask payloads are deflated in the background. */
const COMPACT_IDLE_DELAY_MS = 500;

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}

function entryIsCompactable(entry: RetainedTileEntry): boolean {
  return entry.kind === 'compressed-mask'
    && entry.incompressible !== true
    && entry.payload.byteLength > 0
    && (entry.encoding === 'mask8-raw' || entry.encoding === 'rgba8-raw');
}

/** Deflates one raw mask payload; the replacement decodes to the same pixels. */
function compactRetainedEntry(entry: RetainedTileEntry, codec: RegionTileCodec): RetainedTileEntry {
  if (entry.kind !== 'compressed-mask' || !entryIsCompactable(entry)) {
    return entry;
  }
  const compressed = codec.deflateSync(entry.payload, { level: 1 });
  if (compressed.byteLength >= entry.payload.byteLength) {
    return { ...entry, incompressible: true };
  }
  const owned = compressed.byteOffset === 0 && compressed.byteLength === compressed.buffer.byteLength
    ? compressed
    : compressed.slice();
  return {
    ...entry,
    encoding: entry.encoding === 'mask8-raw' ? 'mask8-deflate' : 'rgba8-deflate',
    payload: owned,
  };
}

/**
 * Replaces raw mask payloads in `lists` with deflated ones in place, in slices of at most
 * {@link COMPACT_SLICE_MS} with an event-loop yield between them, so neither background
 * compaction nor spill preparation runs one long main-thread task. Every replacement
 * decodes to identical pixels, so replay at any point in between stays exact.
 */
async function compactRetainedEntriesInSlices(
  lists: readonly RetainedTileEntry[][],
  codec: RegionTileCodec,
  shouldStop: () => boolean,
  onReplace: (deltaBytes: number) => void,
): Promise<boolean> {
  let sliceStart = performance.now();
  for (const list of lists) {
    for (let index = 0; index < list.length; index += 1) {
      if (shouldStop()) {
        return false;
      }
      const entry = list[index]!;
      if (!entryIsCompactable(entry)) {
        continue;
      }
      const next = compactRetainedEntry(entry, codec);
      list[index] = next;
      if (entry.kind === 'compressed-mask' && next.kind === 'compressed-mask') {
        onReplace(next.payload.byteLength - entry.payload.byteLength);
      }
      if (performance.now() - sliceStart >= COMPACT_SLICE_MS) {
        await yieldToEventLoop();
        sliceStart = performance.now();
      }
    }
  }
  return !shouldStop();
}

function makeMaskEntry(
  tile: RawTextureTileSnapshot,
  encoding: 'mask8-raw' | 'solid-mask8' | 'rgba8-raw',
  payload: Uint8Array,
): RetainedTileEntry {
  return {
    kind: 'compressed-mask',
    role: tile.role,
    storage: 'rgba8',
    x: tile.x,
    y: tile.y,
    width: tile.width,
    height: tile.height,
    glY: tile.glY,
    encoding,
    payload,
  };
}

function packRetainedTile(tile: RawTextureTileSnapshot): RetainedTileEntry {
  if (
    tile.role !== 'resource-mask'
    || tile.storage !== 'rgba8'
    || !(tile.data instanceof Uint8Array)
    || tile.data.length !== tile.width * tile.height * 4
  ) {
    return { kind: 'raw', tile: { ...tile } };
  }

  const src = tile.data;
  const pixelCount = tile.width * tile.height;
  if (pixelCount === 0) {
    return makeMaskEntry(tile, 'mask8-raw', new Uint8Array(0));
  }

  // Pack canonical grayscale masks ([v, v, v, 255]) in one pass as 1-byte
  // solid-mask8 (uniform tiles) or mask8-raw; deflate is deferred to spill so
  // edit commit and hot Undo/Redo never run synchronous zlib on the main thread.
  if (IS_LITTLE_ENDIAN && (src.byteOffset & 3) === 0) {
    const words = new Uint32Array(src.buffer, src.byteOffset, pixelCount);
    const firstWord = words[0]!;
    const firstValue = firstWord & 0xff;
    if ((firstWord | 0) === (-16777216 | (firstValue * 0x010101))) {
      let pixel = 1;
      while (pixel < pixelCount && words[pixel] === firstWord) {
        pixel += 1;
      }
      if (pixel === pixelCount) {
        return makeMaskEntry(tile, 'solid-mask8', new Uint8Array([firstValue]));
      }
      const gray = new Uint8Array(pixelCount);
      gray.fill(firstValue, 0, pixel);
      let canonical = true;
      for (; pixel < pixelCount; pixel += 1) {
        const word = words[pixel]!;
        const value = word & 0xff;
        if ((word | 0) !== (-16777216 | (value * 0x010101))) {
          canonical = false;
          break;
        }
        gray[pixel] = value;
      }
      if (canonical) {
        return makeMaskEntry(tile, 'mask8-raw', gray);
      }
    }
  } else {
    const firstValue = src[0]!;
    if (src[1] === firstValue && src[2] === firstValue && src[3] === 255) {
      let pixel = 1;
      while (pixel < pixelCount) {
        const offset = pixel * 4;
        if (
          src[offset] !== firstValue
          || src[offset + 1] !== firstValue
          || src[offset + 2] !== firstValue
          || src[offset + 3] !== 255
        ) {
          break;
        }
        pixel += 1;
      }
      if (pixel === pixelCount) {
        return makeMaskEntry(tile, 'solid-mask8', new Uint8Array([firstValue]));
      }
      const gray = new Uint8Array(pixelCount);
      gray.fill(firstValue, 0, pixel);
      let canonical = true;
      for (; pixel < pixelCount; pixel += 1) {
        const offset = pixel * 4;
        const red = src[offset]!;
        if (src[offset + 1] !== red || src[offset + 2] !== red || src[offset + 3] !== 255) {
          canonical = false;
          break;
        }
        gray[pixel] = red;
      }
      if (canonical) {
        return makeMaskEntry(tile, 'mask8-raw', gray);
      }
    }
  }

  return makeMaskEntry(tile, 'rgba8-raw', src.slice());
}

/** A deflated payload exists only because the codec packed or hydrated it, so it is in memory here. */
function inflateRetainedPayload(payload: Uint8Array): Uint8Array {
  const codec = regionTileCodecIfLoaded();
  if (!codec) {
    throw new Error('Retained raster tile history is compressed and its codec is not loaded.');
  }
  return codec.inflateSync(payload);
}

function unpackRetainedTile(entry: RetainedTileEntry): RawTextureTileSnapshot {
  if (entry.kind === 'raw') {
    return entry.tile;
  }

  const pixelCount = entry.width * entry.height;
  let data: Uint8Array;
  if (entry.encoding === 'solid-mask8') {
    const value = entry.payload[0]!;
    data = new Uint8Array(pixelCount * 4);
    if (IS_LITTLE_ENDIAN) {
      new Int32Array(data.buffer).fill(-16777216 | (value * 0x010101));
    } else {
      for (let pixel = 0; pixel < pixelCount; pixel += 1) {
        const offset = pixel * 4;
        data[offset] = value;
        data[offset + 1] = value;
        data[offset + 2] = value;
        data[offset + 3] = 255;
      }
    }
  } else if (entry.encoding === 'mask8-deflate' || entry.encoding === 'mask8-raw') {
    const gray = entry.encoding === 'mask8-deflate' ? inflateRetainedPayload(entry.payload) : entry.payload;
    data = new Uint8Array(pixelCount * 4);
    if (IS_LITTLE_ENDIAN) {
      const words = new Int32Array(data.buffer);
      for (let pixel = 0; pixel < pixelCount; pixel += 1) {
        words[pixel] = -16777216 | (gray[pixel]! * 0x010101);
      }
    } else {
      for (let pixel = 0; pixel < pixelCount; pixel += 1) {
        const value = gray[pixel]!;
        const offset = pixel * 4;
        data[offset] = value;
        data[offset + 1] = value;
        data[offset + 2] = value;
        data[offset + 3] = 255;
      }
    }
  } else {
    data = entry.encoding === 'rgba8-deflate' ? inflateRetainedPayload(entry.payload) : entry.payload.slice();
  }

  return {
    role: entry.role,
    storage: entry.storage,
    x: entry.x,
    y: entry.y,
    width: entry.width,
    height: entry.height,
    glY: entry.glY,
    data,
  };
}

function adoptRetainedEntries(
  rawTiles: readonly RawTextureTileSnapshot[],
  packedEntries: readonly RetainedTileEntry[] | undefined,
): RetainedTileEntry[] {
  if (packedEntries && packedEntries.length === rawTiles.length) {
    return packedEntries.map((entry) => (
      entry.kind === 'raw' ? { kind: 'raw', tile: { ...entry.tile } } : { ...entry }
    ));
  }
  return rawTiles.map(packRetainedTile);
}

function retainedTileEntriesByteLength(entries: readonly RetainedTileEntry[]): number {
  return entries.reduce(
    (total, entry) => total + (entry.kind === 'raw' ? entry.tile.data.byteLength : entry.payload.byteLength),
    0,
  );
}

/**
 * Half-float and float32 color tiles serialize raw (GUS1 encodingCode 0) unless
 * uniform, 1-byte solid-mask8 tiles need no deflate, and raw mask payloads
 * defer deflate to background spill. Kept inline here so
 * regionTileSpillSerialization stays lazy.
 */
function retainedEntriesNeedSpillCodec(
  before: readonly RetainedTileEntry[],
  after: readonly RetainedTileEntry[],
): boolean {
  const needs = (entry: RetainedTileEntry) => {
    if (entry.kind === 'raw') {
      return (
        (entry.tile.storage !== 'rgba16f-half' && entry.tile.storage !== 'rgba16f-float32')
        || rawTileDataIsUniform(entry.tile.data, rawTilePixelStrideBytes(entry.tile.storage))
      );
    }
    return entryIsCompactable(entry);
  };
  return before.some(needs) || after.some(needs);
}

/**
 * Owns replay, on-device tile spilling, and retirement for a tile pair already
 * admitted by the planner.
 *
 * The caller keeps every policy decision: capture, compatibility, fallback,
 * store publication and selection accounting. Array containers and snapshot
 * descriptors are copied at admission while their typed-array buffers transfer
 * by retention contract (or compress down to 1-channel 8-bit mask payloads). A
 * live restore port is resolved for every replay, so renderer replacement is
 * honored and a failed replay remains retryable.
 */
export function createCompatibleRegionTileDiffCommandParts(
  target: CompatibleRegionTileTarget,
  diff: RegionTileDiff,
  resolveRestorePorts: () => CompatibleRegionTileRestorePorts | null | undefined,
): CompatibleRegionTileDiffCommandParts {
  const retainedTarget = { layerId: target.layerId, kind: target.kind } as const;
  let disposed = false;
  let resident: {
    before: RetainedTileEntry[];
    after: RetainedTileEntry[];
  } | null = {
    before: adoptRetainedEntries(diff.before, diff.packed?.before),
    after: adoptRetainedEntries(diff.after, diff.packed?.after),
  };
  const memoryBytes = retainedTileEntriesByteLength(resident.before) + retainedTileEntriesByteLength(resident.after);
  let residentBytes = memoryBytes;
  let compactTimer = null as ReturnType<typeof setTimeout> | null;
  let logicalSpilled = false;
  let persistedOnDisk = false;
  let spillId: string | null = null;
  let spillPromise: Promise<boolean> | null = null;
  let hydratePromise: Promise<boolean> | null = null;
  let spillEpoch = 0;
  // The device would not take it (a full disk). It stays in memory, so History must count it and may let it go;
  // offering it to the disk again at every edit would keep it for nothing, and memory would grow without an end.
  let writeRefused = false;

  const restoreChecked = (direction: 'redo' | 'undo') => {
    // Retirement must fail before touching the live renderer. A missing or
    // failed renderer leaves ownership intact so the same History action can
    // be retried after the bridge recovers.
    if (disposed) {
      throw new Error('Retained raster tile history has been disposed.');
    }

    const retained = resident;
    if (!retained) {
      throw new Error('Retained raster tile history is spilled and must be hydrated before replay.');
    }

    spillEpoch += 1;
    logicalSpilled = false;

    const ports = resolveRestorePorts();

    if (!ports?.restoreDrawableTilesChecked) {
      throw new Error('Checked raster tile restore is unavailable.');
    }

    const beforeTiles = retained.before.map(unpackRetainedTile);
    const afterTiles = retained.after.map(unpackRetainedTile);

    if (direction === 'redo') {
      ports.restoreDrawableTilesChecked(retainedTarget.layerId, retainedTarget.kind, afterTiles, beforeTiles);
    } else {
      ports.restoreDrawableTilesChecked(retainedTarget.layerId, retainedTarget.kind, beforeTiles, afterTiles);
    }
  };

  const residentHasCompactable = (target: { before: RetainedTileEntry[]; after: RetainedTileEntry[] }) => (
    target.before.some(entryIsCompactable) || target.after.some(entryIsCompactable)
  );

  /** Deflates `target` in slices while it is still the resident pair; replay stays exact throughout. */
  const compactResident = (
    target: { before: RetainedTileEntry[]; after: RetainedTileEntry[] },
    codec: RegionTileCodec,
  ) => compactRetainedEntriesInSlices(
    [target.before, target.after],
    codec,
    () => disposed || resident !== target,
    (delta) => { residentBytes += delta; },
  );

  // Mask payloads stay raw at commit so the edit and an immediate Undo never run zlib; once the
  // gesture has been quiet for a moment they are deflated in the background, which brings the
  // resident footprint back to what main-thread deflate at commit used to retain.
  const scheduleBackgroundCompaction = () => {
    if (compactTimer !== null || disposed || !resident || !residentHasCompactable(resident)) {
      return;
    }
    compactTimer = setTimeout(() => {
      compactTimer = null;
      const target = resident;
      if (disposed || !target) {
        return;
      }
      void loadRegionTileCodec()
        .then((codec) => compactResident(target, codec))
        .catch(() => false);
    }, COMPACT_IDLE_DELAY_MS);
  };

  const spill: PaintedStepSpill = {
    target: retainedTarget,
    undoOnCopy: (copyId, ports) => {
      if (disposed || !resident || !ports.restoreDrawableTilesChecked) throw new Error('This step cannot be undone on a copy.');
      ports.restoreDrawableTilesChecked(copyId, retainedTarget.kind, resident.before.map(unpackRetainedTile), resident.after.map(unpackRetainedTile));
    },
    canSpill: () => !disposed && !writeRefused && !logicalSpilled && resident !== null && memoryBytes > 0 && isRegionTileSpillAvailable(),
    residentMemoryBytes: () => (disposed || logicalSpilled || resident === null ? 0 : residentBytes),
    needsHydration: () => !disposed && resident === null && persistedOnDisk,
    beginSpill: () => {
      if (disposed) {
        return Promise.resolve(false);
      }
      if (persistedOnDisk) {
        logicalSpilled = true;
        resident = null;
        return Promise.resolve(true);
      }
      if (!resident) {
        return Promise.resolve(false);
      }
      if (spillPromise) {
        return spillPromise;
      }
      if (!isRegionTileSpillAvailable()) {
        return Promise.resolve(false);
      }

      logicalSpilled = true;
      const epoch = ++spillEpoch;
      const snapshot = resident;
      const id = spillId ?? (spillId = createRegionTileSpillId());

      // Half-float and float32 layer tiles serialize raw with GUS1 encodingCode 0;
      // only load the deflate codec when at least one entry uses zlib.
      const codecPromise = retainedEntriesNeedSpillCodec(snapshot.before, snapshot.after)
        ? loadRegionTileCodec()
        : Promise.resolve(null);
      // Deflate happens in time slices before serialization, so the serializer itself only copies
      // already-compressed mask payloads and the spill never holds the main thread in one long task.
      spillPromise = Promise.all([codecPromise, import('./regionTileSpillSerialization')]).then(async ([codec, { serializeRetainedTilePair }]) => {
        if (codec && !disposed) {
          await compactResident(snapshot, codec);
        }
        return disposed
          ? 'unavailable' as const
          : writeRegionTileSpillRecord(id, serializeRetainedTilePair(snapshot.before, snapshot.after, codec));
      }).then(
        (backend) => {
          spillPromise = null;
          if (disposed) {
            void deleteRegionTileSpillRecord(id);
            return false;
          }
          writeRefused = backend !== 'opfs' && backend !== 'idb';
          if (writeRefused) {
            if (spillEpoch === epoch) {
              logicalSpilled = false;
            }
            return false;
          }
          persistedOnDisk = true;
          if (spillEpoch === epoch) {
            resident = null;
          }
          return true;
        },
        () => {
          spillPromise = null;
          writeRefused = true;
          if (!disposed && spillEpoch === epoch) {
            logicalSpilled = false;
          }
          return false;
        },
      );
      return spillPromise;
    },
    hydrate: () => {
      if (disposed) {
        return Promise.resolve(false);
      }
      spillEpoch += 1;
      if (resident !== null) {
        logicalSpilled = false;
        return Promise.resolve(true);
      }
      if (!persistedOnDisk || !spillId) {
        return Promise.resolve(false);
      }
      if (hydratePromise) {
        return hydratePromise;
      }

      const id = spillId;
      hydratePromise = Promise.all([readRegionTileSpillRecord(id), import('./regionTileSpillSerialization')]).then(
        async ([bytes, { deserializeRetainedTilePair, spillBlobNeedsCodec }]) => {
          if (disposed || !bytes) {
            return false;
          }
          const codec = spillBlobNeedsCodec(bytes) ? await loadRegionTileCodec() : null;
          if (disposed) {
            return false;
          }
          const decoded = deserializeRetainedTilePair(bytes, codec);
          if (!decoded) {
            return false;
          }
          resident = decoded;
          residentBytes = retainedTileEntriesByteLength(decoded.before) + retainedTileEntriesByteLength(decoded.after);
          logicalSpilled = false;
          scheduleBackgroundCompaction();
          return true;
        },
      ).then(
        (ok) => {
          hydratePromise = null;
          return ok;
        },
        () => {
          hydratePromise = null;
          return false;
        },
      );
      return hydratePromise;
    },
  };

  scheduleBackgroundCompaction();

  return {
    redo: () => restoreChecked('redo'),
    undo: () => restoreChecked('undo'),
    memoryBytes,
    spill,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      spillEpoch += 1;
      resident = null;
      if (compactTimer !== null) {
        clearTimeout(compactTimer);
        compactTimer = null;
      }
      logicalSpilled = false;
      if (spillId) {
        const id = spillId;
        spillId = null;
        persistedOnDisk = false;
        void deleteRegionTileSpillRecord(id);
      }
    },
  };
}

export type RegionTileHistoryPlan =
  /** Retain this pruned pair instead of two full-layer snapshots. */
  | { status: 'tiles'; diff: RegionTileDiff }
  /** Every covered tile is byte-identical: the gesture changed nothing. */
  | { status: 'no-op' }
  /** No usable tile path — the caller keeps its full-layer snapshot fallback. */
  | { status: 'unavailable' };

export interface RegionTileCapturePorts {
  /** Reads the tile grid from one resource id (a backup, or the live drawable). */
  captureTiles: (sourceId: string, rects: readonly TileCaptureRect[]) => RawTextureTileSnapshot[];
  /** Optional single-readback pair capture for matching before/after drawables. */
  captureTilePair?: (
    beforeSourceId: string,
    afterSourceId: string,
    rects: readonly TileCaptureRect[],
  ) => { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] };
}

/**
 * Builds the retained before/after tile pair for a completed region edit.
 *
 * Fail-closed by construction: any missing port, degenerate rect, incomplete
 * capture, or thrown GL error yields `unavailable`, and the caller must then
 * publish its existing full-layer snapshot command. Capture is the only fallible
 * phase — once this returns `tiles`, publication is unconditional.
 */
export function planRegionTileHistory(
  ports: RegionTileCapturePorts | null | undefined,
  beforeSourceId: string,
  afterSourceId: string,
  rect: PixelRegionRect | null,
  width: number,
  height: number,
  tileSize = RASTER_HISTORY_TILE_SIZE,
  kind: CompatibleRegionTileTarget['kind'] = 'layer',
): RegionTileHistoryPlan {
  if (!rect) {
    return { status: 'unavailable' };
  }

  const clamped = clampRegionRect(rect, width, height);

  return clamped
    ? planRegionTileHistoryFromRects(
      ports,
      beforeSourceId,
      afterSourceId,
      regionTileRects(clamped, width, height, tileSize),
      width,
      height,
      kind,
    )
    : { status: 'unavailable' };
}

/**
 * Compare full-drawable fallbacks one tile pair at a time without retaining a full CPU copy.
 * `within` is the caller's promise that no texel outside that rect was written, so only the
 * grid tiles it touches are read; an edit under a small selection then costs a few readbacks
 * instead of every unchanged tile above it.
 */
export function drawableMatchesBackup(
  ports: RegionTileCapturePorts | null | undefined,
  beforeSourceId: string,
  afterSourceId: string,
  width: number,
  height: number,
  within?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null,
): boolean {
  if (!ports || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return false;
  const step = RASTER_HISTORY_TILE_SIZE;
  const x0 = within ? Math.max(0, Math.floor(within.x / step) * step) : 0;
  const y0 = within ? Math.max(0, Math.floor(within.y / step) * step) : 0;
  const x1 = within ? Math.min(width, Math.ceil(within.x + within.w)) : width;
  const y1 = within ? Math.min(height, Math.ceil(within.y + within.h)) : height;
  if (![x0, y0, x1, y1].every(Number.isFinite)) return false;
  try {
    for (let y = y0; y < y1; y += RASTER_HISTORY_TILE_SIZE) {
      for (let x = x0; x < x1; x += RASTER_HISTORY_TILE_SIZE) {
        const rect = { x, y, width: Math.min(RASTER_HISTORY_TILE_SIZE, width - x), height: Math.min(RASTER_HISTORY_TILE_SIZE, height - y) };
        const pair = ports.captureTilePair?.(beforeSourceId, afterSourceId, [rect]) ?? {
          before: ports.captureTiles(beforeSourceId, [rect]), after: ports.captureTiles(afterSourceId, [rect]),
        };
        const tile = pair.before[0];
        if (pair.before.length !== 1 || pair.after.length !== 1 || !tile
          || tile.x !== x || tile.y !== y || tile.width !== rect.width || tile.height !== rect.height
          || tile.data.byteLength === 0 || !rawTextureTilesEqual(pair.before, pair.after)) return false;
      }
    }
    return true;
  } catch { return false; }
}

/**
 * Same contract as {@link planRegionTileHistory} for callers that already hold a
 * tile-rect list — for example a stroke that pruned whole grid cells whose brush
 * coverage is zero.
 */
export function planRegionTileHistoryFromRects(
  ports: RegionTileCapturePorts | null | undefined,
  beforeSourceId: string,
  afterSourceId: string,
  rects: readonly TileCaptureRect[],
  width: number,
  height: number,
  kind: CompatibleRegionTileTarget['kind'] = 'layer',
): RegionTileHistoryPlan {
  if (!ports || rects.length === 0 || !regionTilesAreCheaper(rects, width, height, kind)) {
    return { status: 'unavailable' };
  }

  try {
    const pair = ports.captureTilePair
      ? ports.captureTilePair(beforeSourceId, afterSourceId, rects)
      : {
          before: ports.captureTiles(beforeSourceId, rects),
          after: ports.captureTiles(afterSourceId, rects),
        };
    const { before, after } = pair;

    if (before.length !== rects.length || after.length !== rects.length) {
      return { status: 'unavailable' };
    }

    // A "before" snapshot read from a backup resource and an "after" snapshot
    // read from the live drawable must agree on storage and role before any
    // tile diff can be published.
    if (before.some((tile, index) => tile.storage !== after[index]?.storage || tile.role !== after[index]?.role)) {
      return { status: 'unavailable' };
    }

    const pruned = pruneIdenticalRawTextureTilePairs(before, after);

    if (pruned.before.length === 0) {
      return { status: 'no-op' };
    }

    const hasMaskTiles = pruned.before.some((tile) => tile.role === 'resource-mask' && tile.storage === 'rgba8');
    if (hasMaskTiles) {
      const packedBefore = pruned.before.map(packRetainedTile);
      const packedAfter = pruned.after.map(packRetainedTile);
      const packedBytes = retainedTileEntriesByteLength(packedBefore) + retainedTileEntriesByteLength(packedAfter);
      return {
        status: 'tiles',
        diff: {
          before: pruned.before,
          after: pruned.after,
          bytes: packedBytes,
          packed: {
            before: packedBefore,
            after: packedAfter,
          },
        },
      };
    }

    return {
      status: 'tiles',
      diff: {
        before: pruned.before,
        after: pruned.after,
        bytes: rawTextureTilesByteLength(pruned.before) + rawTextureTilesByteLength(pruned.after),
      },
    };
  } catch {
    return { status: 'unavailable' };
  }
}
