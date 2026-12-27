import type { CubeLut3D } from '@/lib/pixelOps/lutCube';
import { countNoun } from '@/lib/shell/copyFormat';
import type { Document } from './Document';

/** The GPU and archive contract deliberately cap local 3D color cubes at 32³. */
export const DOCUMENT_LUT_MAX_SIZE = 32;
export const DOCUMENT_LUT_MAX_ASSETS = 16;
export const DOCUMENT_LUT_MAX_BYTES = 8 * 1024 * 1024;
export const DOCUMENT_LUT_DIGEST_PREFIX = 'sha256:';

export interface LutAsset {
  readonly id: string;
  readonly digest: string;
  readonly title: string | null;
  readonly size: number;
  readonly domainMin: readonly [number, number, number];
  readonly domainMax: readonly [number, number, number];
  /**
   * A defensive copy of the immutable RGB triples, R fastest then G then B.
   *
   * Typed arrays cannot be frozen: exposing the canonical buffer would allow a
   * caller to alter pixels after their digest has been recorded.  Every read
   * therefore receives a copy.  This is deliberately not an adjustment
   * parameter or an automation transport.
   */
  readonly data: Float32Array;
}

export type DocumentLutAssets = Readonly<Record<string, LutAsset>>;

const INVALID_SHAPE = 'LUT asset shape is invalid.';

export function lutAssetByteLength(asset: LutAsset): number { return asset.size ** 3 * 3 * Float32Array.BYTES_PER_ELEMENT; }

export function isLutAssetId(value: unknown): value is string {
  return typeof value === 'string'
    && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)
    && value !== '__proto__' && value !== 'constructor' && value !== 'prototype';
}

function emptyAssetMap(): Record<string, LutAsset> {
  return Object.create(null) as Record<string, LutAsset>;
}

export function documentLutAssetBytes(assets: DocumentLutAssets): number {
  const bytes = Object.values(assets).reduce((total, asset) => total + lutAssetByteLength(asset), 0);
  return Number.isSafeInteger(bytes) ? bytes : Number.MAX_SAFE_INTEGER;
}

export function assertLutAssetAdmission(assets: DocumentLutAssets, next: LutAsset): void {
  if (!isLutAssetId(next.id)) throw new Error('LUT asset id is invalid.');
  if (!validAssetShape(next)) throw new Error(INVALID_SHAPE);
  const existing = assets[next.id];
  const sameDigest = Object.values(assets).find((asset) => asset.digest === next.digest);
  if (sameDigest && sameDigest.id !== next.id) return;
  const count = Object.keys(assets).length + (existing ? 0 : 1);
  const bytes = documentLutAssetBytes(assets) - (existing ? lutAssetByteLength(existing) : 0) + lutAssetByteLength(next);
  if (count > DOCUMENT_LUT_MAX_ASSETS) throw new Error(`A document can retain at most ${countNoun(DOCUMENT_LUT_MAX_ASSETS, 'local LUT file')}.`);
  if (!Number.isSafeInteger(bytes) || bytes > DOCUMENT_LUT_MAX_BYTES) throw new Error('Local LUT files exceed this document’s 8 MiB safety limit.');
}

export function isLutDigest(value: unknown): value is string {
  return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
}

export async function createLutAsset(id: string, cube: CubeLut3D): Promise<LutAsset> {
  if (!isLutAssetId(id)) throw new Error('LUT asset id is invalid.');
  // Copy all semantic fields before the first await. File picker callers hand
  // us mutable typed arrays, and a late mutation must never change bytes after
  // their admission/digest has been decided.
  const size = cube.size;
  const domainMin = [...cube.domainMin] as [number, number, number];
  const domainMax = [...cube.domainMax] as [number, number, number];
  const data = cube.data.slice();
  if (size > DOCUMENT_LUT_MAX_SIZE) throw new Error(`LUT files larger than ${DOCUMENT_LUT_MAX_SIZE} are not supported.`);
  const expected = size ** 3 * 3;
  if (data.length !== expected) throw new Error('LUT data length does not match its declared cube size.');
  const digest = await lutPayloadDigest(size, domainMin, domainMax, data);
  const asset = immutableLutAsset({
    id,
    digest,
    title: cube.title,
    size,
    domainMin: Object.freeze(domainMin) as [number, number, number],
    domainMax: Object.freeze(domainMax) as [number, number, number],
    data,
  });
  // cloneLutAssets drops any shape it cannot hold, so an asset that fails here
  // would become an empty slot in the document's map rather than an error.
  if (!validAssetShape(asset)) throw new Error(INVALID_SHAPE);
  return asset;
}

export function cloneLutAssets(assets: DocumentLutAssets | null | undefined): DocumentLutAssets {
  const clone = emptyAssetMap();
  if (!assets || typeof assets !== 'object') return Object.freeze(clone);
  for (const [id, asset] of Object.entries(assets)) {
    if (!asset || typeof asset !== 'object' || !isLutAssetId(id) || !isLutAssetId(asset.id) || id !== asset.id || !validAssetShape(asset)) continue;
    clone[id] = immutableLutAsset(asset);
  }
  return Object.freeze(clone);
}

/**
 * The only admission path for structured-cloned recovery/Library payloads.
 * Stored typed arrays are untrusted after an interrupted write or old-schema
 * upgrade, so semantic digests are recomputed before an effect can use them.
 */
export async function normalizeStoredLutDocument<T extends { lutAssets?: unknown; layers: Document['layers'] }>(document: T): Promise<T> {
  const assets = await normalizeStoredLutAssets(document.lutAssets);
  const layers = document.layers.map((layer) => ({
    ...layer,
    effects: layer.effects.map((effect) => {
      if (effect.type !== '3d-lut') return effect;
      const id = typeof effect.params.assetId === 'string' ? effect.params.assetId : '';
      const digest = typeof effect.params.digest === 'string' ? effect.params.digest : '';
      const asset = assets[id];
      return !asset || asset.digest !== digest
        ? { ...effect, enabled: false, disabledReason: 'missing-lut-asset' as const }
        : effect.disabledReason === 'missing-lut-asset'
          ? { ...effect, disabledReason: undefined }
          : effect;
    }),
  }));
  return { ...document, layers, lutAssets: assets } as T;
}

export async function normalizeStoredLutAssets(value: unknown): Promise<DocumentLutAssets> {
  const result = emptyAssetMap();
  if (!value || typeof value !== 'object') return Object.freeze(result);
  const seenIds = new Set<string>();
  const seenDigests = new Set<string>();
  let bytes = 0;
  for (const [id, candidate] of Object.entries(value)) {
    if (!candidate || typeof candidate !== 'object' || seenIds.has(id)) continue;
    const raw = candidate as Partial<LutAsset>;
    const size = raw.size;
    const digest = raw.digest;
    const sourceData = raw.data;
    const sourceMin = raw.domainMin;
    const sourceMax = raw.domainMax;
    // This is the last read from untrusted structured-clone state before the
    // first await below. Every validation, hash and admitted asset uses only
    // these private snapshots, closing a mutation-between-hash-and-clone race.
    const data = sourceData instanceof Float32Array ? sourceData.slice() : null;
    const min = Array.isArray(sourceMin) ? [sourceMin[0], sourceMin[1], sourceMin[2]] as [unknown, unknown, unknown] : null;
    const max = Array.isArray(sourceMax) ? [sourceMax[0], sourceMax[1], sourceMax[2]] as [unknown, unknown, unknown] : null;
    const assetId = raw.id;
    const title = typeof raw.title === 'string' ? raw.title : null;
    if (!isLutAssetId(id) || assetId !== id || !isLutAssetId(assetId) || !isLutDigest(digest) || seenDigests.has(digest)
      || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 2 || size > DOCUMENT_LUT_MAX_SIZE
      || !data || data.length !== size ** 3 * 3 || !min || !max
      || min.some((item) => typeof item !== 'number' || !Number.isFinite(item)) || max.some((item) => typeof item !== 'number' || !Number.isFinite(item))
      || min.some((item, index) => (item as number) >= (max[index] as number))) continue;
    const nextBytes = size ** 3 * 3 * Float32Array.BYTES_PER_ELEMENT;
    if (seenIds.size >= DOCUMENT_LUT_MAX_ASSETS || bytes + nextBytes > DOCUMENT_LUT_MAX_BYTES || Array.from(data).some((item) => !Number.isFinite(item))) continue;
    const domainMin = min as [number, number, number];
    const domainMax = max as [number, number, number];
    if (await lutPayloadDigest(size, domainMin, domainMax, data) !== digest) continue;
    const admitted = cloneLutAssets({ [id]: { id, digest, title, size, domainMin, domainMax, data } });
    const asset = admitted[id];
    if (!asset) continue;
    result[id] = asset; seenIds.add(id); seenDigests.add(digest); bytes += nextBytes;
  }
  return Object.freeze(result);
}

/** Returns the canonical asset for a digest, keeping duplicate imports local and bounded. */
export function lutAssetForDigest(assets: DocumentLutAssets, digest: string): LutAsset | undefined {
  return Object.values(assets).find((asset) => asset.digest === digest);
}

function validAssetShape(asset: LutAsset): boolean {
  return isLutDigest(asset.digest)
    && Number.isSafeInteger(asset.size) && asset.size >= 2 && asset.size <= DOCUMENT_LUT_MAX_SIZE
    && asset.data.length === asset.size ** 3 * 3
    && asset.domainMin.length === 3 && asset.domainMax.length === 3
    && asset.domainMin.every(Number.isFinite) && asset.domainMax.every(Number.isFinite)
    && asset.domainMin.every((value, index) => value < asset.domainMax[index]!);
}

function immutableLutAsset(source: LutAsset): LutAsset {
  const payload = source.data.slice();
  const asset: Omit<LutAsset, 'data'> & { readonly data?: Float32Array } = {
    id: source.id,
    digest: source.digest,
    title: source.title,
    size: source.size,
    domainMin: Object.freeze([...source.domainMin]) as [number, number, number],
    domainMax: Object.freeze([...source.domainMax]) as [number, number, number],
  };
  Object.defineProperty(asset, 'data', { enumerable: true, get: () => payload.slice() });
  return Object.freeze(asset) as LutAsset;
}

/**
 * Digest the complete lookup semantics, not merely the samples. The fixed
 * little-endian frame prevents a LUT with the same cube values but a different
 * declared input domain from aliasing a different color operation.
 */
export async function lutPayloadDigest(
  size: number,
  domainMin: readonly [number, number, number],
  domainMax: readonly [number, number, number],
  data: Float32Array,
): Promise<string> {
  const frame = new ArrayBuffer(8 + 6 * Float64Array.BYTES_PER_ELEMENT + data.length * Float32Array.BYTES_PER_ELEMENT);
  const view = new DataView(frame);
  view.setUint32(0, 0x474c5554, false); // "GLUT", semantic LUT framing marker.
  view.setUint32(4, size, true);
  [...domainMin, ...domainMax].forEach((value, index) => view.setFloat64(8 + index * Float64Array.BYTES_PER_ELEMENT, value, true));
  for (let index = 0, offset = 8 + 6 * Float64Array.BYTES_PER_ELEMENT; index < data.length; index += 1, offset += Float32Array.BYTES_PER_ELEMENT) {
    view.setFloat32(offset, data[index]!, true);
  }
  if (!globalThis.crypto?.subtle) throw new Error('Secure digest support is unavailable for LUT import.');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', frame);
  return DOCUMENT_LUT_DIGEST_PREFIX + Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
}
