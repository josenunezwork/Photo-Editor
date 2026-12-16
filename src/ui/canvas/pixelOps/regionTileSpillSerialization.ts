import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import type { RegionTileCodec } from './regionTileCodec';
import type { RetainedTileEntry } from './regionTileHistory';
import { rawTileDataIsUniform, rawTilePixelStrideBytes } from './regionTileUniform';

const SPILL_ROLES: readonly RawTextureTileSnapshot['role'][] = [
  'resource-color',
  'resource-mask',
  'selection-mask',
];
const SPILL_STORAGES: readonly RawTextureTileSnapshot['storage'][] = [
  'rgba16f-float32',
  'rgba8',
  'r16f-half',
  'r8',
  // Layer stroke tiles are read back as half floats; appended so stored codes stay stable.
  'rgba16f-half',
];

export function rawSpillStorageSkipsCompression(storage: RawTextureTileSnapshot['storage']): boolean {
  return storage === 'rgba16f-half' || storage === 'rgba16f-float32';
}

/** Half/float tiles spill raw unless they are flat, where deflate is nearly free and ~1000x smaller. */
export function rawTileSpillSkipsCompression(tile: RawTextureTileSnapshot): boolean {
  return rawSpillStorageSkipsCompression(tile.storage) && !rawTileDataIsUniform(tile.data, rawTilePixelStrideBytes(tile.storage));
}

/**
 * Inspects GUS1 entry headers without decoding payloads to tell whether hydrating
 * or replaying this spill blob requires the deflate/inflate codec in memory.
 */
export function spillBlobNeedsCodec(blob: Uint8Array): boolean {
  if (blob.byteLength < 12 || blob[0] !== 0x47 || blob[1] !== 0x55 || blob[2] !== 0x53 || blob[3] !== 0x31) {
    return false;
  }

  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const beforeCount = view.getUint32(4, true);
  const afterCount = view.getUint32(8, true);
  const totalCount = beforeCount + afterCount;
  let offset = 12;

  for (let index = 0; index < totalCount; index += 1) {
    if (offset + 28 > blob.byteLength) {
      return false;
    }
    const kindCode = blob[offset]!;
    const encodingCode = blob[offset + 3]!;
    const payloadLength = view.getUint32(offset + 24, true);
    offset += 28;
    if (offset + payloadLength > blob.byteLength) {
      return false;
    }
    // Raw deflated tiles (code 1) and deflated mask entries (codes 2, 4) need inflateSync
    // during deserialize; raw (0, 3, 5) and 1-byte solid-mask8 (6) entries need no codec.
    if (
      (kindCode === 0 && encodingCode === 1)
      || (kindCode !== 0 && (encodingCode === 2 || encodingCode === 4))
    ) {
      return true;
    }
    offset += payloadLength;
  }

  return false;
}

function typedViewFromRawBytes(
  bytes: Uint8Array,
  storage: RawTextureTileSnapshot['storage'],
  allowSharedBuffer: boolean,
): RawTextureTileSnapshot['data'] | null {
  const isExact = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
  if (storage === 'rgba16f-float32') {
    if ((bytes.byteLength & 3) !== 0) {
      return null;
    }
    if (allowSharedBuffer) {
      return (bytes.byteOffset & 3) === 0
        ? new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >>> 2)
        : new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    }
    return isExact
      ? new Float32Array(bytes.buffer)
      : new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  }

  if (storage === 'r16f-half' || storage === 'rgba16f-half') {
    if ((bytes.byteLength & 1) !== 0) {
      return null;
    }
    if (allowSharedBuffer) {
      return (bytes.byteOffset & 1) === 0
        ? new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >>> 1)
        : new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    }
    return isExact
      ? new Uint16Array(bytes.buffer)
      : new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  }

  return allowSharedBuffer || isExact
    ? bytes
    : new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

export function serializeRetainedTilePair(
  before: readonly RetainedTileEntry[],
  after: readonly RetainedTileEntry[],
  codec?: RegionTileCodec | null,
): Uint8Array {
  const allEntries = [...before, ...after];
  const prepared = allEntries.map((entry) => {
    if (entry.kind === 'raw') {
      const rawView = new Uint8Array(
        entry.tile.data.buffer,
        entry.tile.data.byteOffset,
        entry.tile.data.byteLength,
      );
      const compressed = rawTileSpillSkipsCompression(entry.tile) || !codec
        ? null
        : codec.deflateSync(rawView, { level: 1 });
      const useCompressed = compressed !== null && compressed.byteLength < rawView.byteLength;
      return {
        kindCode: 0,
        roleCode: Math.max(0, SPILL_ROLES.indexOf(entry.tile.role)),
        storageCode: Math.max(0, SPILL_STORAGES.indexOf(entry.tile.storage)),
        encodingCode: useCompressed ? 1 : 0,
        x: entry.tile.x,
        y: entry.tile.y,
        width: entry.tile.width,
        height: entry.tile.height,
        glY: entry.tile.glY,
        payload: useCompressed ? compressed : rawView,
      };
    }

    let encodingCode: number;
    let payload: Uint8Array;
    if (entry.encoding === 'solid-mask8') {
      encodingCode = 6;
      payload = entry.payload;
    } else if (entry.encoding === 'mask8-raw') {
      const compressed = codec && entry.payload.byteLength > 0 && entry.incompressible !== true
        ? codec.deflateSync(entry.payload, { level: 1 })
        : null;
      const useCompressed = compressed !== null && compressed.byteLength < entry.payload.byteLength;
      encodingCode = useCompressed ? 2 : 3;
      payload = useCompressed ? compressed : entry.payload;
    } else if (entry.encoding === 'rgba8-raw') {
      const compressed = codec && entry.payload.byteLength > 0 && entry.incompressible !== true
        ? codec.deflateSync(entry.payload, { level: 1 })
        : null;
      const useCompressed = compressed !== null && compressed.byteLength < entry.payload.byteLength;
      encodingCode = useCompressed ? 4 : 5;
      payload = useCompressed ? compressed : entry.payload;
    } else if (entry.encoding === 'mask8-deflate') {
      encodingCode = 2;
      payload = entry.payload;
    } else {
      encodingCode = 4;
      payload = entry.payload;
    }
    return {
      kindCode: 1,
      roleCode: Math.max(0, SPILL_ROLES.indexOf(entry.role)),
      storageCode: Math.max(0, SPILL_STORAGES.indexOf(entry.storage)),
      encodingCode,
      x: entry.x,
      y: entry.y,
      width: entry.width,
      height: entry.height,
      glY: entry.glY,
      payload,
    };
  });

  const totalBytes = 12 + prepared.reduce((sum, item) => sum + 28 + item.payload.byteLength, 0);
  const buffer = new ArrayBuffer(totalBytes);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  bytes[0] = 0x47;
  bytes[1] = 0x55;
  bytes[2] = 0x53;
  bytes[3] = 0x31;
  view.setUint32(4, before.length, true);
  view.setUint32(8, after.length, true);

  let offset = 12;
  for (const item of prepared) {
    bytes[offset] = item.kindCode;
    bytes[offset + 1] = item.roleCode;
    bytes[offset + 2] = item.storageCode;
    bytes[offset + 3] = item.encodingCode;
    view.setInt32(offset + 4, item.x, true);
    view.setInt32(offset + 8, item.y, true);
    view.setUint32(offset + 12, item.width, true);
    view.setUint32(offset + 16, item.height, true);
    view.setInt32(offset + 20, item.glY, true);
    view.setUint32(offset + 24, item.payload.byteLength, true);
    bytes.set(item.payload, offset + 28);
    offset += 28 + item.payload.byteLength;
  }

  return bytes;
}

export function deserializeRetainedTilePair(
  blob: Uint8Array,
  codec?: RegionTileCodec | null,
): { before: RetainedTileEntry[]; after: RetainedTileEntry[] } | null {
  if (blob.byteLength < 12 || blob[0] !== 0x47 || blob[1] !== 0x55 || blob[2] !== 0x53 || blob[3] !== 0x31) {
    return null;
  }

  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const beforeCount = view.getUint32(4, true);
  const afterCount = view.getUint32(8, true);
  const totalCount = beforeCount + afterCount;
  const decoded: RetainedTileEntry[] = [];
  let offset = 12;

  for (let index = 0; index < totalCount; index += 1) {
    if (offset + 28 > blob.byteLength) {
      return null;
    }
    const kindCode = blob[offset]!;
    const role = SPILL_ROLES[blob[offset + 1]!] ?? 'resource-color';
    const storage = SPILL_STORAGES[blob[offset + 2]!] ?? 'rgba8';
    const encodingCode = blob[offset + 3]!;
    const x = view.getInt32(offset + 4, true);
    const y = view.getInt32(offset + 8, true);
    const width = view.getUint32(offset + 12, true);
    const height = view.getUint32(offset + 16, true);
    const glY = view.getInt32(offset + 20, true);
    const payloadLength = view.getUint32(offset + 24, true);
    offset += 28;
    if (offset + payloadLength > blob.byteLength) {
      return null;
    }
    const payloadSlice = blob.subarray(offset, offset + payloadLength);
    offset += payloadLength;

    if (kindCode === 0) {
      let data: RawTextureTileSnapshot['data'] | null = null;
      if (encodingCode === 0) {
        data = typedViewFromRawBytes(payloadSlice, storage, true);
      } else if (encodingCode === 1) {
        if (!codec) {
          return null;
        }
        let rawBytes: Uint8Array;
        try {
          rawBytes = codec.inflateSync(payloadSlice);
        } catch {
          return null;
        }
        data = typedViewFromRawBytes(rawBytes, storage, false);
      } else {
        return null;
      }
      if (!data) {
        return null;
      }
      decoded.push({
        kind: 'raw',
        tile: { role, storage, x, y, width, height, glY, data },
      });
    } else {
      const pixelCount = width * height;
      if (encodingCode === 2 || encodingCode === 4) {
        if (!codec) {
          return null;
        }
        let inflated: Uint8Array;
        try {
          inflated = codec.inflateSync(payloadSlice);
        } catch {
          return null;
        }
        const expectedBytes = encodingCode === 2 ? pixelCount : pixelCount * 4;
        if (inflated.byteLength !== expectedBytes) {
          return null;
        }
        const ownedPayload = inflated.byteOffset === 0 && inflated.byteLength === inflated.buffer.byteLength
          ? inflated
          : inflated.slice();
        decoded.push({
          kind: 'compressed-mask',
          role,
          storage: 'rgba8',
          x,
          y,
          width,
          height,
          glY,
          encoding: encodingCode === 2 ? 'mask8-raw' : 'rgba8-raw',
          payload: ownedPayload,
        });
      } else if (encodingCode === 3) {
        if (payloadSlice.byteLength !== pixelCount) {
          return null;
        }
        decoded.push({
          kind: 'compressed-mask',
          role,
          storage: 'rgba8',
          x,
          y,
          width,
          height,
          glY,
          encoding: 'mask8-raw',
          payload: payloadSlice,
        });
      } else if (encodingCode === 5) {
        if (payloadSlice.byteLength !== pixelCount * 4) {
          return null;
        }
        decoded.push({
          kind: 'compressed-mask',
          role,
          storage: 'rgba8',
          x,
          y,
          width,
          height,
          glY,
          encoding: 'rgba8-raw',
          payload: payloadSlice,
        });
      } else if (encodingCode === 6) {
        if (payloadSlice.byteLength !== 1 || pixelCount === 0) {
          return null;
        }
        decoded.push({
          kind: 'compressed-mask',
          role,
          storage: 'rgba8',
          x,
          y,
          width,
          height,
          glY,
          encoding: 'solid-mask8',
          payload: payloadSlice,
        });
      } else {
        return null;
      }
    }
  }

  return {
    before: decoded.slice(0, beforeCount),
    after: decoded.slice(beforeCount),
  };
}

