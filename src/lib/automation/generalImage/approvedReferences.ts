import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, generalImageByteLength, isValidGeneralImagePixels } from './pixels';
import type {
  GeneralImageApprovedReference,
  GeneralImageAsset,
  GeneralImageImageServiceDescriptor,
  GeneralImagePixels,
  GeneralImageServiceRequest,
} from './types';

/** Bounded limits for the read-only selected-reference carrier (ADR 0164). */
export const GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS = /*#__PURE__*/ Object.freeze({
  maxCount: 4,
  maxEdge: 2048,
  maxPixels: 2_000_000,
  maxTotalPixels: 4_000_000,
  maxPurposeCharacters: 500,
  maxPngBytes: 12 * 1024 * 1024,
} as const);

export const GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE =
  'Use this reference photo only for visual appearance cues (interior look, lighting, materials); preserve the target photo layout and never copy the reference layout or logo.';

const SHA256_RE = /^[a-f0-9]{64}$/;
const ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
export const OPENAI_REFERENCE_IMAGE_EXECUTION_REVISION = 'openai-image-png-v6';

/** Returns true only when the paired image service admits disclosed person-attached references. */
export function imageServiceSupportsApprovedReferences(
  service: (Pick<GeneralImageImageServiceDescriptor, 'provider'> & Partial<Pick<GeneralImageImageServiceDescriptor, 'executionRevision'>>) | null | undefined,
): boolean {
  return service?.provider === 'gemini'
    || (service?.provider === 'openai' && service.executionRevision === OPENAI_REFERENCE_IMAGE_EXECUTION_REVISION);
}

/** Computes bounded reference dimensions fitting both `maxEdge` and `maxPixels` without upscaling. */
export function approvedReferenceTargetDimensions(
  width: number,
  height: number,
  limits: Readonly<{ maxEdge: number; maxPixels: number }> = GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS,
): Readonly<{ width: number; height: number }> | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  if (width <= limits.maxEdge && height <= limits.maxEdge && width * height <= limits.maxPixels) {
    return Object.freeze({ width, height });
  }
  const edgeScale = limits.maxEdge / Math.max(width, height);
  const pixelScale = Math.sqrt(limits.maxPixels / (width * height));
  const scale = Math.min(1, edgeScale, pixelScale);
  let dstW = Math.max(1, Math.min(limits.maxEdge, Math.floor(width * scale)));
  let dstH = Math.max(1, Math.min(limits.maxEdge, Math.floor(height * scale)));
  while (dstW * dstH > limits.maxPixels && (dstW > 1 || dstH > 1)) {
    if (dstW >= dstH) dstW -= 1;
    else dstH -= 1;
  }
  return Object.freeze({ width: dstW, height: dstH });
}

/**
 * Alpha-weighted box downsampling on straight-alpha RGBA8 pixels without touching a 2D canvas.
 * Preserves straight alpha so transparent edges never darken opaque neighbours.
 */
export function downsampleRgba8StraightAlpha(
  source: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  if (dstW === srcW && dstH === srcH) return source.slice();
  const dstCount = dstW * dstH;
  const accR = new Uint32Array(dstCount);
  const accG = new Uint32Array(dstCount);
  const accB = new Uint32Array(dstCount);
  const accA = new Uint32Array(dstCount);
  const accSamples = new Uint32Array(dstCount);
  const xMap = new Uint16Array(srcW);
  for (let sx = 0; sx < srcW; sx += 1) {
    xMap[sx] = Math.min(dstW - 1, Math.floor((sx * dstW) / srcW));
  }
  for (let sy = 0; sy < srcH; sy += 1) {
    const dyOffset = Math.min(dstH - 1, Math.floor((sy * dstH) / srcH)) * dstW;
    let srcOffset = sy * srcW * 4;
    for (let sx = 0; sx < srcW; sx += 1) {
      const dstIdx = dyOffset + xMap[sx]!;
      const a = source[srcOffset + 3]!;
      if (a > 0) {
        accR[dstIdx] = accR[dstIdx]! + source[srcOffset]! * a;
        accG[dstIdx] = accG[dstIdx]! + source[srcOffset + 1]! * a;
        accB[dstIdx] = accB[dstIdx]! + source[srcOffset + 2]! * a;
        accA[dstIdx] = accA[dstIdx]! + a;
      }
      accSamples[dstIdx] = accSamples[dstIdx]! + 1;
      srcOffset += 4;
    }
  }
  const out = new Uint8Array(dstCount * 4);
  for (let index = 0; index < dstCount; index += 1) {
    const totalA = accA[index]!;
    const samples = accSamples[index]!;
    if (totalA === 0 || samples === 0) continue;
    const outOffset = index * 4;
    out[outOffset] = Math.round(accR[index]! / totalA);
    out[outOffset + 1] = Math.round(accG[index]! / totalA);
    out[outOffset + 2] = Math.round(accB[index]! / totalA);
    out[outOffset + 3] = Math.round(totalA / samples);
  }
  return out;
}

/** Bounds raw RGBA8 reference pixels to the approved-reference size envelope and encodes them. */
export function boundGeneralImageReferencePixels(
  width: number,
  height: number,
  rgba: Uint8Array,
): GeneralImagePixels | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || rgba.byteLength !== width * height * 4) {
    return null;
  }
  const target = approvedReferenceTargetDimensions(width, height);
  if (!target) return null;
  const bounded = target.width === width && target.height === height
    ? rgba
    : downsampleRgba8StraightAlpha(rgba, width, height, target.width, target.height);
  return encodeGeneralImagePixels(target.width, target.height, bounded);
}

/** Ensures a `role: 'reference'` asset fits within the image-service reference bounds, downsampling locally if needed. */
export function boundGeneralImageReferenceAsset(asset: GeneralImageAsset): GeneralImageAsset | null {
  if (asset.role !== 'reference' || !isValidGeneralImagePixels(asset)) return null;
  if (
    asset.width <= GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxEdge
    && asset.height <= GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxEdge
    && asset.width * asset.height <= GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxPixels
  ) {
    return asset;
  }
  const decoded = decodeGeneralImagePixels(asset);
  if (!decoded) return null;
  try {
    const bounded = boundGeneralImageReferencePixels(asset.width, asset.height, decoded);
    return bounded ? Object.freeze({ ...asset, ...bounded }) : null;
  } finally {
    decoded.fill(0);
  }
}

function parseReferenceAsset(value: unknown): GeneralImageAsset | null {
  const v = readExactDataRecord(value, { required: ['id', 'name', 'role', 'width', 'height', 'rgbaBase64'] });
  if (
    !v
    || typeof v.id !== 'string' || !ID_RE.test(v.id)
    || typeof v.name !== 'string' || !v.name.trim() || v.name.length > 256
    || v.role !== 'reference'
    || typeof v.width !== 'number' || typeof v.height !== 'number' || typeof v.rgbaBase64 !== 'string'
    || generalImageByteLength(v.width, v.height) === null
    || v.width > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxEdge
    || v.height > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxEdge
    || v.width * v.height > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxPixels
  ) {
    return null;
  }
  const pixels = { width: v.width, height: v.height, rgbaBase64: v.rgbaBase64 };
  if (!isValidGeneralImagePixels(pixels)) return null;
  return Object.freeze({ id: v.id, name: v.name, role: 'reference' as const, ...pixels });
}

/** Fail-closed parser for one person-disclosed reference photo; refuses any entry without `disclosed === true`. */
export function parseGeneralImageApprovedReference(value: unknown): GeneralImageApprovedReference | null {
  const v = readExactDataRecord(value, { required: ['asset', 'purpose', 'disclosed'], optional: ['pixelSha256'] });
  if (!v || v.disclosed !== true) return null;
  if (typeof v.purpose !== 'string' || !v.purpose.trim() || v.purpose.length > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxPurposeCharacters) {
    return null;
  }
  if (v.pixelSha256 !== undefined && (typeof v.pixelSha256 !== 'string' || !SHA256_RE.test(v.pixelSha256))) {
    return null;
  }
  const asset = parseReferenceAsset(v.asset);
  if (!asset) return null;
  return Object.freeze({
    asset,
    purpose: v.purpose,
    disclosed: true as const,
    ...(typeof v.pixelSha256 === 'string' ? { pixelSha256: v.pixelSha256 } : {}),
  });
}

/** Fail-closed parser for a bounded list of 1..4 unique person-disclosed reference photos. */
export function parseGeneralImageApprovedReferences(value: unknown): readonly GeneralImageApprovedReference[] | null {
  const list = readDenseDataArray(value, GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount);
  if (!list || list.length === 0) return null;
  const parsed: GeneralImageApprovedReference[] = [];
  const ids = new Set<string>();
  let totalPixels = 0;
  for (const item of list) {
    const entry = parseGeneralImageApprovedReference(item);
    if (!entry || ids.has(entry.asset.id)) return null;
    ids.add(entry.asset.id);
    totalPixels += entry.asset.width * entry.asset.height;
    if (totalPixels > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxTotalPixels) return null;
    parsed.push(entry);
  }
  return Object.freeze(parsed);
}

/** Parses an exact list of SHA-256 hex digests matching the supplied approved references. */
export function parseGeneralImageApprovedReferenceDigests(
  value: unknown,
  references: readonly GeneralImageApprovedReference[],
): readonly string[] | null {
  if (references.length === 0) return null;
  const list = readDenseDataArray(value, GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount);
  if (!list || list.length !== references.length) return null;
  const digests: string[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index];
    if (typeof item !== 'string' || !SHA256_RE.test(item)) return null;
    const expected = references[index]?.pixelSha256;
    if (expected !== undefined && expected !== item) return null;
    digests.push(item);
  }
  return Object.freeze(digests);
}

/** Returns all approved references carried on a service request (single or multi). */
export function approvedReferencesOf(
  request: Pick<GeneralImageServiceRequest, 'approvedReference' | 'approvedReferences'>,
): readonly GeneralImageApprovedReference[] {
  if (request.approvedReferences !== undefined) return request.approvedReferences;
  return request.approvedReference !== undefined ? [request.approvedReference] : [];
}
