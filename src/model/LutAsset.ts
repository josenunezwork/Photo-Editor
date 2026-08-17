import type { CubeLut3D } from '@/lib/lutCube';

/** The GPU and archive contract deliberately cap local 3D color cubes at 32³. */
export const DOCUMENT_LUT_MAX_SIZE = 32;
export const DOCUMENT_LUT_DIGEST_PREFIX = 'sha256:';

export interface LutAsset {
  readonly id: string;
  readonly digest: string;
  readonly title: string | null;
  readonly size: number;
  readonly domainMin: readonly [number, number, number];
  readonly domainMax: readonly [number, number, number];
  /** Immutable RGB triples, R fastest then G then B; never an adjustment parameter. */
  readonly data: Float32Array;
}

export type DocumentLutAssets = Readonly<Record<string, LutAsset>>;

export function isLutDigest(value: unknown): value is string {
  return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
}

export async function createLutAsset(id: string, cube: CubeLut3D): Promise<LutAsset> {
  if (!id || !id.trim()) throw new Error('LUT asset id is required.');
  if (cube.size > DOCUMENT_LUT_MAX_SIZE) throw new Error(`3D LUTs larger than ${DOCUMENT_LUT_MAX_SIZE} are not supported.`);
  const expected = cube.size ** 3 * 3;
  if (cube.data.length !== expected) throw new Error('LUT data length does not match its declared cube size.');
  const digest = await lutPayloadDigest(cube.data);
  return Object.freeze({
    id,
    digest,
    title: cube.title,
    size: cube.size,
    domainMin: Object.freeze([...cube.domainMin]) as [number, number, number],
    domainMax: Object.freeze([...cube.domainMax]) as [number, number, number],
    data: cube.data.slice(),
  });
}

export function cloneLutAssets(assets: DocumentLutAssets): DocumentLutAssets {
  const clone: Record<string, LutAsset> = {};
  for (const [id, asset] of Object.entries(assets)) {
    clone[id] = Object.freeze({
      ...asset,
      domainMin: Object.freeze([...asset.domainMin]) as [number, number, number],
      domainMax: Object.freeze([...asset.domainMax]) as [number, number, number],
      data: asset.data.slice(),
    });
  }
  return Object.freeze(clone);
}

export function lutAssetMatchesReference(asset: LutAsset | undefined, assetId: unknown, digest: unknown): asset is LutAsset {
  return typeof assetId === 'string' && typeof digest === 'string' && asset?.id === assetId && asset.digest === digest;
}

async function sha256Float32(data: Float32Array): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Secure digest support is unavailable for LUT import.');
  const bytes = data.slice();
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes.buffer);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
}

export async function lutPayloadDigest(data: Float32Array): Promise<string> {
  return DOCUMENT_LUT_DIGEST_PREFIX + await sha256Float32(data);
}
