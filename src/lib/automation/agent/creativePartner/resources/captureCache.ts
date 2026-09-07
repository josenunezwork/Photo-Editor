import { isExactDataRecord } from '@/lib/automation/guards';
import type { CreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentSourceV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { inspectCreativePartnerNativePixelsV1, type CreativePartnerBufferLeaseV1, type CreativePartnerNativePixelsV1, type CreativePartnerProofBufferPoolV1 } from './proofBufferPool';
import { createCreativePartnerTileCoverageV1, creativePartnerTileMatchesV1, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, type CreativePartnerNativeStorageV1, type CreativePartnerTileRectV1 } from './tileCoverage';

export interface CreativePartnerCaptureKeyV1 {
  readonly source: CreativeAssignmentSourceV1;
  readonly graphDigest: string;
  readonly maskDigest: string | null;
  readonly resourceEpoch: number;
  readonly storage: CreativePartnerNativeStorageV1;
  readonly tile: CreativePartnerTileRectV1;
}
const CACHE_LIMIT = 32 * 1024 * 1024;
const CACHE_MAX_ENTRIES = 128;
function snapshotKey(value: CreativePartnerCaptureKeyV1): CreativePartnerCaptureKeyV1 | null {
  try {
    if (!isExactDataRecord(value) || Object.keys(value).length !== 6) return null;
    const source = parseCreativeAssignmentSourceV1(value.source);
    if (!source || typeof value.graphDigest !== 'string' || !/^[a-f0-9]{64}$/.test(value.graphDigest) || !(value.maskDigest === null || typeof value.maskDigest === 'string' && value.maskDigest.length > 0 && value.maskDigest.length <= 200)
      || !Number.isSafeInteger(value.resourceEpoch) || value.resourceEpoch < 0 || !['rgba8', 'rgba16f-float32'].includes(value.storage)) return null;
    const coverage = createCreativePartnerTileCoverageV1(source.width, source.height);
    if (!coverage || !isExactDataRecord(value.tile) || !Number.isSafeInteger(value.tile.index) || value.tile.index < 0 || value.tile.index >= coverage.tileCount) return null;
    const edge = CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, columns = Math.ceil(source.width / edge);
    const x = value.tile.index % columns * edge, y = Math.floor(value.tile.index / columns) * edge;
    const width = Math.min(edge, source.width - x), height = Math.min(edge, source.height - y);
    const tile = Object.freeze({ index: value.tile.index, x, y, width, height, glY: source.height - y - height });
    if (!creativePartnerTileMatchesV1(value.tile, tile)) return null;
    return Object.freeze({ source, graphDigest: value.graphDigest, maskDigest: value.maskDigest, resourceEpoch: value.resourceEpoch, storage: value.storage, tile });
  } catch { return null; }
}
/** Reference-tile acceleration only. Private copied entries never expose arrays or proof authority. */
export function createCreativePartnerCaptureCacheV1(input: Readonly<{
  pool: CreativePartnerProofBufferPoolV1;
  isCurrent: (key: CreativePartnerCaptureKeyV1) => boolean;
  limitBytes?: number;
}>) {
  const { pool, isCurrent } = input;
  const limit = input.limitBytes ?? CACHE_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > CACHE_LIMIT) return null;
  const entries = new Map<string, { key: CreativePartnerCaptureKeyV1; pixels: CreativePartnerNativePixelsV1; lease: CreativePartnerBufferLeaseV1; bytes: number }>();
  let bytes = 0, disposed = false;
  const current = (key: CreativePartnerCaptureKeyV1): boolean => { try { return !disposed && isCurrent(key); } catch { return false; } };
  const remove = (id: string) => {
    const entry = entries.get(id);
    if (entry) { entries.delete(id); bytes -= entry.bytes; pool.release(entry.lease); }
  };
  const clear = () => { for (const id of entries.keys()) remove(id); };
  return Object.freeze({
    put(value: CreativePartnerCaptureKeyV1, pixels: CreativePartnerNativePixelsV1): boolean {
      const key = snapshotKey(value);
      if (!key || !current(key)) return false;
      const inspected = inspectCreativePartnerNativePixelsV1(pixels, key.storage);
      const required = key.tile.width * key.tile.height * (key.storage === 'rgba8' ? 4 : 16);
      if (!inspected || inspected.byteLength !== required || required > limit) return false;
      const id = JSON.stringify(key);
      remove(id);
      while ((bytes + required > limit || entries.size >= CACHE_MAX_ENTRIES) && entries.size) remove(entries.keys().next().value!);
      const lease = pool.reserve(required);
      if (!lease) return false;
      try {
        const copy = key.storage === 'rgba8'
          ? new Uint8Array(new Uint8Array(inspected.buffer, inspected.byteOffset, required))
          : new Float32Array(new Float32Array(inspected.buffer, inspected.byteOffset, required / 4));
        if (!current(key) || !pool.isCurrent(lease)) { pool.release(lease); return false; }
        entries.set(id, { key, pixels: copy, lease, bytes: required }); bytes += required;
        return true;
      } catch { pool.release(lease); return false; }
    },
    /** Caller supplies and accounts its own destination; a miss allocates nothing. */
    readInto(value: CreativePartnerCaptureKeyV1, target: CreativePartnerNativePixelsV1): boolean {
      const key = snapshotKey(value);
      if (!key) return false;
      const id = JSON.stringify(key), entry = entries.get(id);
      if (!entry) return false;
      if (!current(entry.key) || !pool.isCurrent(entry.lease)) { remove(id); return false; }
      const inspected = inspectCreativePartnerNativePixelsV1(target, entry.key.storage);
      if (!inspected || inspected.byteLength !== entry.bytes) return false;
      if (entry.key.storage === 'rgba8') Uint8Array.prototype.set.call(target, entry.pixels);
      else Float32Array.prototype.set.call(target, entry.pixels);
      if (!current(entry.key) || !pool.isCurrent(entry.lease)) {
        if (entry.key.storage === 'rgba8') Uint8Array.prototype.fill.call(target, 0); else Float32Array.prototype.fill.call(target, 0);
        remove(id); return false;
      }
      entries.delete(id); entries.set(id, entry);
      return true;
    },
    clear,
    dispose() { disposed = true; clear(); },
    snapshot: () => Object.freeze({ entries: entries.size, retainedBytes: bytes, limitBytes: limit, limitEntries: CACHE_MAX_ENTRIES, disposed }),
  });
}
