import { AUTOMATION_CORE_BUDGETS, canonicalStableJson, digestCanonicalJson, sha256Bytes } from '../../core';
import { digestCreativeStudioArtifactV1, parseBrandPolicyV1, parseDesignCandidateSpecV1, type StudioDigest } from '../contracts';
import { evaluateStudioEvidenceQaV1, STUDIO_EVIDENCE_DEFAULT_QA_POLICY_V1 } from './qa';
import type { StudioColorMetadataV1, StudioEvidenceBuildInputV1, StudioEvidenceCaptureV1, StudioEvidenceImageInputV1, StudioEvidenceImageManifestV1, StudioEvidencePackV1, StudioEvidenceQaPolicyV1, StudioSceneFactsV1 } from './types';

export const STUDIO_EVIDENCE_PACK_V1 = 'studio-evidence-pack-v1' as const;
export const STUDIO_EVIDENCE_MAX_IMAGES_V1 = 8;
export const STUDIO_EVIDENCE_MAX_IMAGE_BYTES_V1 = 1_048_576;
export const STUDIO_EVIDENCE_DEFAULT_AGGREGATE_BYTES_V1 = 2 * 1_048_576;
const SHA256 = /^[a-f0-9]{64}$/u;
const ROLE_PRIORITY: Readonly<Record<StudioEvidenceImageInputV1['role'], number>> = Object.freeze({ full: 0, preview: 1, diff: 2, before: 3, crop: 4 });
interface CaptureProof { readonly bytes: Uint8Array; readonly width: number; readonly height: number; readonly mediaType: StudioEvidenceImageInputV1['mediaType']; }
const captures = new WeakMap<object, CaptureProof>();

/** Minimal binary validation for the only currently admitted capture format. */
export function createStudioEvidenceCaptureV1(input: Readonly<{ bytes: Uint8Array; width: number; height: number; mediaType: 'image/png' }>): StudioEvidenceCaptureV1 | null {
  const bytes = input.bytes;
  if (!(bytes instanceof Uint8Array) || !positiveInteger(input.width, 2_048) || !positiveInteger(input.height, 2_048) || bytes.byteLength < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47 || bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
  const width = ((bytes[16] ?? 0) << 24) | ((bytes[17] ?? 0) << 16) | ((bytes[18] ?? 0) << 8) | (bytes[19] ?? 0);
  const height = ((bytes[20] ?? 0) << 24) | ((bytes[21] ?? 0) << 16) | ((bytes[22] ?? 0) << 8) | (bytes[23] ?? 0);
  if (width !== input.width || height !== input.height) return null;
  const token = Object.freeze(Object.create(null)) as StudioEvidenceCaptureV1;
  captures.set(token, Object.freeze({ bytes: new Uint8Array(bytes), width, height, mediaType: input.mediaType }));
  return token;
}

function validDigest(value: unknown): value is StudioDigest { return typeof value === 'string' && SHA256.test(value); }
function nonNegativeInteger(value: unknown, maximum: number): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum; }
function positiveInteger(value: unknown, maximum: number): value is number { return nonNegativeInteger(value, maximum) && value > 0; }
function validRect(value: { x: number; y: number; width: number; height: number }, width: number, height: number): boolean {
  return [value.x, value.y, value.width, value.height].every((item) => Number.isFinite(item)) && value.width > 0 && value.height > 0 && value.x >= 0 && value.y >= 0 && value.x + value.width <= width && value.y + value.height <= height;
}
function validScene(scene: StudioSceneFactsV1): boolean {
  if (!positiveInteger(scene.documentWidth, 100_000) || !positiveInteger(scene.documentHeight, 100_000) || !nonNegativeInteger(scene.editableLayerCount, 10_000) || !nonNegativeInteger(scene.flattenedLayerCount, 10_000)) return false;
  if (scene.layoutFrames.length > 128 || scene.textBoxes.length > 128 || scene.safeZones.length > 32 || scene.usedColors.length > 128 || scene.usedFontFamilies.length > 128) return false;
  if (!Object.values(scene.layerTypeCounts).every((count) => nonNegativeInteger(count, 10_000))) return false;
  if (!scene.layoutFrames.every((frame) => validRect(frame, scene.documentWidth, scene.documentHeight)) || !scene.safeZones.every((zone) => validRect(zone, scene.documentWidth, scene.documentHeight))) return false;
  if (!scene.textBoxes.every((box) => validRect(box.frame, scene.documentWidth, scene.documentHeight) && (box.overflow === null || typeof box.overflow === 'boolean') && (box.fontFamily === null || box.fontFamily.length <= 256) && (box.foregroundColor === null || box.foregroundColor.length <= 16) && (box.backgroundColor === null || box.backgroundColor.length <= 16))) return false;
  return [scene.sourceCoverageBp, scene.alignmentErrorBp, scene.spacingDeviationBp].every((value) => value === null || nonNegativeInteger(value, 10_000));
}
function validColor(color: StudioColorMetadataV1): boolean {
  return color.workingSpace === 'linear-srgb' && color.workingPrecision === 'float16' && color.displaySpace === 'srgb' && ['embedded', 'declared-srgb', 'unmanaged'].includes(color.sourceProfile) && (color.profileFingerprint === null || validDigest(color.profileFingerprint));
}
function policyFrom(input: StudioEvidenceBuildInputV1): StudioEvidenceQaPolicyV1 | null {
  const merged = { ...STUDIO_EVIDENCE_DEFAULT_QA_POLICY_V1, ...input.qaPolicy };
  return Number.isFinite(merged.minimumContrastRatio) && merged.minimumContrastRatio >= 1 && merged.minimumContrastRatio <= 21
    && [merged.minimumSourceCoverageBp, merged.maximumAlignmentErrorBp, merged.maximumSpacingDeviationBp].every((value) => nonNegativeInteger(value, 10_000))
    && nonNegativeInteger(merged.maximumFlattenedLayers, 10_000) ? Object.freeze(merged) : null;
}
function sortImages(images: readonly StudioEvidenceImageInputV1[]): readonly StudioEvidenceImageInputV1[] {
  return [...images].sort((left, right) => ROLE_PRIORITY[left.role] - ROLE_PRIORITY[right.role] || (left.cropOrdinal ?? -1) - (right.cropOrdinal ?? -1));
}

/** Reads only own enumerable data descriptors and detaches before any async digest. */
function detached(value: unknown, depth = 0): unknown | null {
  if (depth > 16 || value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value && typeof value === 'object' && captures.has(value)) return value;
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (!value || typeof value !== 'object' || Object.getOwnPropertySymbols(value).length !== 0) return null;
  const prototype = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    if (prototype !== Array.prototype || Object.getOwnPropertyNames(value).length !== value.length + 1) return null;
    const copy: unknown[] = [];
    for (let index = 0; index < value.length; index += 1) { const descriptor = Object.getOwnPropertyDescriptor(value, String(index)); if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') || !descriptor.enumerable) return null; const item = detached(descriptor.value, depth + 1); if (item === null && descriptor.value !== null) return null; copy.push(item); }
    return copy;
  }
  if (prototype !== Object.prototype && prototype !== null) return null;
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of Object.getOwnPropertyNames(value)) { const descriptor = Object.getOwnPropertyDescriptor(value, key); if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') || !descriptor.enumerable) return null; const item = detached(descriptor.value, depth + 1); if (item === null && descriptor.value !== null) return null; copy[key] = item; }
  return Object.freeze(copy);
}
function snapshotInput(value: unknown): StudioEvidenceBuildInputV1 | null {
  const copy = detached(value);
  if (!copy || typeof copy !== 'object' || Array.isArray(copy)) return null;
  const record = copy as Record<string, unknown>;
  const keys = Object.keys(record);
  const allowed = ['source', 'briefDigest', 'candidate', 'brandPolicy', 'images', 'scene', 'color', 'qaPolicy', 'aggregateByteBudget'];
  if (!['source', 'briefDigest', 'candidate', 'brandPolicy', 'images', 'scene', 'color'].every((key) => Object.prototype.hasOwnProperty.call(record, key)) || keys.some((key) => !allowed.includes(key))) return null;
  return record as unknown as StudioEvidenceBuildInputV1;
}

/**
 * Creates a metadata-only evidence pack. Image bytes are used solely to create
 * domain-separated image digests, then deliberately omitted from the result.
 */
export async function buildStudioEvidencePackV1(input: unknown): Promise<StudioEvidencePackV1 | null> {
  const snapshot = snapshotInput(input);
  if (!snapshot) return null;
  const safeInput = snapshot;
  const policy = policyFrom(safeInput);
  if (!policy || !validDigest(safeInput.briefDigest) || !validDigest(safeInput.source.sourceDigest) || !nonNegativeInteger(safeInput.source.sourceRevision, Number.MAX_SAFE_INTEGER) || !validScene(safeInput.scene) || !validColor(safeInput.color) || safeInput.images.length > STUDIO_EVIDENCE_MAX_IMAGES_V1) return null;
  const candidate = parseDesignCandidateSpecV1(safeInput.candidate);
  const brandPolicy = safeInput.brandPolicy === null ? null : parseBrandPolicyV1(safeInput.brandPolicy);
  if (!candidate || (safeInput.brandPolicy !== null && !brandPolicy)) return null;
  if (candidate.briefDigest !== safeInput.briefDigest || candidate.source.sourceDigest !== safeInput.source.sourceDigest || candidate.source.sourceRevision !== safeInput.source.sourceRevision) return null;
  const candidateDigest = await digestCreativeStudioArtifactV1(candidate);
  const brandPolicyDigest = brandPolicy === null ? null : await digestCreativeStudioArtifactV1(brandPolicy);
  if (candidate.brandPolicyDigest !== brandPolicyDigest) return null;
  const budget = safeInput.aggregateByteBudget ?? STUDIO_EVIDENCE_DEFAULT_AGGREGATE_BYTES_V1;
  if (!positiveInteger(budget, STUDIO_EVIDENCE_DEFAULT_AGGREGATE_BYTES_V1)) return null;
  const manifests: StudioEvidenceImageManifestV1[] = [];
  const excluded: StudioDigest[] = [];
  let aggregateByteLength = 0;
  const seenRoles = new Set<string>(); const cropOrdinals = new Set<number>();
  for (const image of sortImages(safeInput.images)) {
    const capture = captures.get(image.capture as object);
    if (!positiveInteger(image.width, 2_048) || !positiveInteger(image.height, 2_048) || !capture || capture.width !== image.width || capture.height !== image.height || capture.mediaType !== image.mediaType || capture.bytes.byteLength < 1 || capture.bytes.byteLength > STUDIO_EVIDENCE_MAX_IMAGE_BYTES_V1 || !['image/png', 'image/jpeg', 'image/webp'].includes(image.mediaType) || (image.role === 'crop' && !nonNegativeInteger(image.cropOrdinal ?? -1, 63)) || (image.role !== 'crop' && image.cropOrdinal !== undefined) || (image.role !== 'crop' && seenRoles.has(image.role)) || (image.role === 'crop' && cropOrdinals.has(image.cropOrdinal!))) return null;
    seenRoles.add(image.role); if (image.role === 'crop') cropOrdinals.add(image.cropOrdinal!);
    const digest = await sha256Bytes(capture.bytes, { domain: `${STUDIO_EVIDENCE_PACK_V1}:${image.role}` });
    if (aggregateByteLength + capture.bytes.byteLength > budget) { excluded.push(digest); continue; }
    manifests.push(Object.freeze({ role: image.role, digest, width: image.width, height: image.height, mediaType: image.mediaType, byteLength: capture.bytes.byteLength, cropOrdinal: image.cropOrdinal ?? null }));
    aggregateByteLength += capture.bytes.byteLength;
  }
  const checks = evaluateStudioEvidenceQaV1(safeInput.scene, brandPolicy, policy);
  if (!seenRoles.has('full') || !manifests.some((image) => image.role === 'full') || [...cropOrdinals].some((ordinal, index) => ordinal !== index)) return null;
  const unsigned = { version: STUDIO_EVIDENCE_PACK_V1, source: safeInput.source, briefDigest: safeInput.briefDigest, candidateDigest, images: manifests, excludedImageDigests: excluded, aggregateByteLength, aggregateByteBudget: budget, captureBudgetScope: 'local-raw-capture-only' as const, scene: safeInput.scene, color: safeInput.color, checks, authority: 'read-only-advisory' as const };
  const evidenceDigest = await digestCanonicalJson(JSON.parse(canonicalStableJson(unsigned, AUTOMATION_CORE_BUDGETS.parser)), AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_EVIDENCE_PACK_V1 });
  return Object.freeze({ ...unsigned, evidenceDigest });
}

/** Parses the closed metadata-only pack. It deliberately cannot recover image bytes. */
export function parseStudioEvidencePackV1(value: unknown): StudioEvidencePackV1 | null {
  const copy = detached(value);
  if (!copy || typeof copy !== 'object' || Array.isArray(copy)) return null;
  const record = copy as Record<string, unknown>;
  const required = ['version', 'source', 'briefDigest', 'candidateDigest', 'evidenceDigest', 'images', 'excludedImageDigests', 'aggregateByteLength', 'aggregateByteBudget', 'captureBudgetScope', 'scene', 'color', 'checks', 'authority'];
  if (Object.keys(record).length !== required.length || required.some((key) => !Object.prototype.hasOwnProperty.call(record, key)) || record.version !== STUDIO_EVIDENCE_PACK_V1 || record.captureBudgetScope !== 'local-raw-capture-only' || record.authority !== 'read-only-advisory' || !validDigest(record.briefDigest) || !validDigest(record.candidateDigest) || !validDigest(record.evidenceDigest)) return null;
  const source = record.source as Record<string, unknown>; const images = record.images;
  if (!source || !validDigest(source.sourceDigest) || !nonNegativeInteger(source.sourceRevision, Number.MAX_SAFE_INTEGER) || !Array.isArray(images) || !Array.isArray(record.excludedImageDigests) || !nonNegativeInteger(record.aggregateByteLength, STUDIO_EVIDENCE_DEFAULT_AGGREGATE_BYTES_V1) || !positiveInteger(record.aggregateByteBudget, STUDIO_EVIDENCE_DEFAULT_AGGREGATE_BYTES_V1) || record.aggregateByteLength > record.aggregateByteBudget) return null;
  if (!images.every((image) => image && typeof image === 'object' && validDigest((image as Record<string, unknown>).digest)) || !record.excludedImageDigests.every(validDigest)) return null;
  return Object.freeze(record as unknown as StudioEvidencePackV1);
}
export async function verifyStudioEvidencePackV1(value: unknown): Promise<StudioEvidencePackV1 | null> {
  const pack = parseStudioEvidencePackV1(value); if (!pack) return null;
  const { evidenceDigest: _digest, ...unsigned } = pack;
  const actual = await digestCanonicalJson(JSON.parse(canonicalStableJson(unsigned, AUTOMATION_CORE_BUDGETS.parser)), AUTOMATION_CORE_BUDGETS.parser, { domain: STUDIO_EVIDENCE_PACK_V1 });
  return actual === pack.evidenceDigest ? pack : null;
}
