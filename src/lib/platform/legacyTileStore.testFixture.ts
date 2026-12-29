import { deflateSync } from 'fflate';

import {
  tileAddressKey,
  tileFingerprint,
  tileStorageKey,
  type LayerTileCheckpoint,
  type RasterTile,
  type TileDocumentRecord,
} from './tileStore';

export interface LegacyTileResourceFixture {
  readonly checkpoint: Omit<LayerTileCheckpoint, 'fingerprints'>;
  readonly tiles: readonly RasterTile[];
}

type LegacyStoredTileEncoding = 'solid-rgba8' | 'mask8' | 'mask8-rle' | 'rgba8-rle' | 'rgba8-deflate';

interface LegacyStoredTile extends RasterTile {
  encoding?: LegacyStoredTileEncoding;
  fingerprint: string;
}

const MIN_ENCODED_TILE_RAW_BYTES = 64;
const LIBRARY_TILE_DATABASE_NAME = 'gimpshop-library-tiles';

function encodePackBits(source: Uint8Array, maxBytes: number): Uint8Array | null {
  const out = new Uint8Array(maxBytes);
  let write = 0;
  let read = 0;
  const length = source.byteLength;
  while (read < length) {
    const first = source[read]!;
    let run = 1;
    while (read + run < length && run < 128 && source[read + run] === first) run += 1;
    if (run >= 3) {
      if (write + 2 > maxBytes) return null;
      out[write] = 257 - run;
      out[write + 1] = first;
      write += 2;
      read += run;
      continue;
    }
    const literalStart = read;
    let literalCount = 0;
    while (read < length && literalCount < 128) {
      const b = source[read]!;
      if (read + 2 < length && source[read + 1] === b && source[read + 2] === b) break;
      read += 1;
      literalCount += 1;
    }
    if (write + 1 + literalCount > maxBytes) return null;
    out[write] = literalCount - 1;
    out.set(source.subarray(literalStart, literalStart + literalCount), write + 1);
    write += 1 + literalCount;
  }
  return out.slice(0, write);
}

function encodeRgbaPackBits(raw: Uint8Array, pixelCount: number, maxBytes: number): Uint8Array | null {
  const out = new Uint8Array(maxBytes);
  let write = 0;
  let pixel = 0;
  const samePixel = (a: number, b: number): boolean => {
    const oa = a * 4;
    const ob = b * 4;
    return raw[oa] === raw[ob] && raw[oa + 1] === raw[ob + 1] && raw[oa + 2] === raw[ob + 2] && raw[oa + 3] === raw[ob + 3];
  };
  while (pixel < pixelCount) {
    let run = 1;
    while (pixel + run < pixelCount && run < 128 && samePixel(pixel, pixel + run)) run += 1;
    if (run >= 2) {
      if (write + 5 > maxBytes) return null;
      out[write] = 257 - run;
      const offset = pixel * 4;
      out[write + 1] = raw[offset]!;
      out[write + 2] = raw[offset + 1]!;
      out[write + 3] = raw[offset + 2]!;
      out[write + 4] = raw[offset + 3]!;
      write += 5;
      pixel += run;
      continue;
    }
    const literalStart = pixel;
    let literalCount = 0;
    while (pixel < pixelCount && literalCount < 128) {
      if (pixel + 1 < pixelCount && samePixel(pixel, pixel + 1)) break;
      pixel += 1;
      literalCount += 1;
    }
    const literalBytes = literalCount * 4;
    if (write + 1 + literalBytes > maxBytes) return null;
    out[write] = literalCount - 1;
    out.set(raw.subarray(literalStart * 4, (literalStart + literalCount) * 4), write + 1);
    write += 1 + literalBytes;
  }
  return out.slice(0, write);
}

function encodeLegacyStoredTile(tile: RasterTile, fingerprint: string): LegacyStoredTile {
  const raw = tile.data;
  const pixelCount = tile.width * tile.height;
  if (raw.byteLength < MIN_ENCODED_TILE_RAW_BYTES || raw.byteLength !== pixelCount * 4) {
    return { ...tile, data: raw.slice(), fingerprint };
  }
  const r0 = raw[0]!;
  const g0 = raw[1]!;
  const b0 = raw[2]!;
  const a0 = raw[3]!;
  let uniform = true;
  let greyscaleOpaque = r0 === g0 && r0 === b0 && a0 === 255;
  for (let offset = 4; offset < raw.byteLength; offset += 4) {
    const r = raw[offset]!;
    const g = raw[offset + 1]!;
    const b = raw[offset + 2]!;
    const a = raw[offset + 3]!;
    if (uniform && (r !== r0 || g !== g0 || b !== b0 || a !== a0)) uniform = false;
    if (greyscaleOpaque && (r !== g || r !== b || a !== 255)) greyscaleOpaque = false;
    if (!uniform && !greyscaleOpaque) break;
  }
  if (uniform) return { ...tile, data: Uint8Array.of(r0, g0, b0, a0), encoding: 'solid-rgba8', fingerprint };
  if (greyscaleOpaque) {
    const channel = new Uint8Array(pixelCount);
    for (let index = 0; index < pixelCount; index += 1) channel[index] = raw[index * 4]!;
    const rle = encodePackBits(channel, pixelCount - 1);
    if (rle) return { ...tile, data: rle, encoding: 'mask8-rle', fingerprint };
    return { ...tile, data: channel, encoding: 'mask8', fingerprint };
  }
  const stride = Math.max(1, Math.floor((pixelCount - 1) / 32));
  let repeatedPairs = 0;
  let samples = 0;
  for (let index = 1; index < pixelCount && samples < 32; index += stride) {
    const offset = index * 4;
    if (raw[offset] === raw[offset - 4] && raw[offset + 1] === raw[offset - 3]
      && raw[offset + 2] === raw[offset - 2] && raw[offset + 3] === raw[offset - 1]) repeatedPairs += 1;
    samples += 1;
  }
  if (samples > 0 && repeatedPairs * 4 >= samples) {
    const rle = encodeRgbaPackBits(raw, pixelCount, raw.byteLength - 1);
    if (rle) return { ...tile, data: rle, encoding: 'rgba8-rle', fingerprint };
  }
  const deflated = deflateSync(raw, { level: 1 });
  if (deflated.byteLength > 0 && deflated.byteLength < raw.byteLength) {
    const owned = deflated.byteOffset === 0 && deflated.buffer.byteLength === deflated.byteLength ? deflated : deflated.slice();
    return { ...tile, data: owned, encoding: 'rgba8-deflate', fingerprint };
  }
  return { ...tile, data: raw.slice(), fingerprint };
}

/**
 * Seeds legacy tile-manifest rows directly into IndexedDB so tests can exercise
 * backwards-compatible readers (`loadLayer`, `scanLayerTiles`, `loadDocumentSnapshotIf`)
 * without keeping the retired flat-color-blind tile writer in production code.
 */
export async function writeLegacyTileDocument<Payload>(
  record: TileDocumentRecord<Payload>,
  resources: readonly LegacyTileResourceFixture[],
  databaseName = 'gimpshop-tile-checkpoints',
): Promise<void> {
  const version = databaseName === LIBRARY_TILE_DATABASE_NAME ? 2 : 3;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, version);
    request.onupgradeneeded = () => {
      const upgraded = request.result;
      if (!upgraded.objectStoreNames.contains('manifests')) upgraded.createObjectStore('manifests');
      if (!upgraded.objectStoreNames.contains('tiles')) upgraded.createObjectStore('tiles');
      if (!upgraded.objectStoreNames.contains('documents')) upgraded.createObjectStore('documents');
      if (version >= 3 && !upgraded.objectStoreNames.contains('resources')) upgraded.createObjectStore('resources');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open legacy tile fixture database.'));
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['documents', 'manifests', 'tiles'], 'readwrite');
      const documents = tx.objectStore('documents');
      const manifests = tx.objectStore('manifests');
      const tilesStore = tx.objectStore('tiles');
      const resourceIds = resources.map(({ checkpoint }) => checkpoint.layerId);
      documents.put({ ...record, resourceIds }, record.documentId);
      for (const { checkpoint, tiles } of resources) {
        const fingerprints: Record<string, string> = {};
        for (const tile of tiles) {
          const fingerprint = tileFingerprint(tile.data);
          fingerprints[tileAddressKey(tile)] = fingerprint;
          tilesStore.put(
            encodeLegacyStoredTile(tile, fingerprint),
            tileStorageKey(record.documentId, checkpoint.layerId, tile),
          );
        }
        manifests.put({ ...checkpoint, fingerprints }, `${record.documentId}:${checkpoint.layerId}`);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Unable to write legacy tile fixture.'));
      tx.onabort = tx.onerror;
    });
  } finally {
    db.close();
  }
}
