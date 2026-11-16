import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import type { RegionTileCodec } from './regionTileCodec';
import type { RetainedTileEntry } from './regionTileHistory';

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

export function serializeRetainedTilePair(
  before: readonly RetainedTileEntry[],
  after: readonly RetainedTileEntry[],
  codec: RegionTileCodec,
): Uint8Array {
  const allEntries = [...before, ...after];
  const prepared = allEntries.map((entry) => {
    if (entry.kind === 'raw') {
      const rawView = new Uint8Array(
        entry.tile.data.buffer,
        entry.tile.data.byteOffset,
        entry.tile.data.byteLength,
      );
      const compressed = codec.deflateSync(rawView, { level: 1 });
      const useCompressed = compressed.byteLength < rawView.byteLength;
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

    const encodingCode = entry.encoding === 'mask8-deflate'
      ? 2
      : entry.encoding === 'mask8-raw'
        ? 3
        : entry.encoding === 'rgba8-deflate'
          ? 4
          : 5;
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
      payload: entry.payload,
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
  codec: RegionTileCodec,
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
      const rawBytes = encodingCode === 1 ? codec.inflateSync(payloadSlice) : payloadSlice.slice();
      const aligned = rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength);
      const data = storage === 'rgba16f-float32'
        ? new Float32Array(aligned)
        : storage === 'r16f-half' || storage === 'rgba16f-half'
          ? new Uint16Array(aligned)
          : new Uint8Array(aligned);
      decoded.push({
        kind: 'raw',
        tile: { role, storage, x, y, width, height, glY, data },
      });
    } else {
      const encoding = encodingCode === 2
        ? 'mask8-deflate'
        : encodingCode === 3
          ? 'mask8-raw'
          : encodingCode === 4
            ? 'rgba8-deflate'
            : 'rgba8-raw';
      decoded.push({
        kind: 'compressed-mask',
        role,
        storage: 'rgba8',
        x,
        y,
        width,
        height,
        glY,
        encoding,
        payload: payloadSlice.slice(),
      });
    }
  }

  return {
    before: decoded.slice(0, beforeCount),
    after: decoded.slice(beforeCount),
  };
}

