import { freezeDto, readExactDataRecord } from '../agent/agentAuthorityProfile';
import { AUTOMATION_CORE_BUDGETS, canonicalStableJson, sha256Bytes } from '../core/index';
import { SPATIAL_MASK_MAX_DIMENSION, SPATIAL_MASK_MAX_PIXELS } from './spatialMaskStore';
import { consumeAcceptedLocalSegmentationBackgroundAuthority, type AcceptedLocalSegmentationMask } from './localSegmentation';

/** Correlation-only descriptor. It cannot prove that a person approved a treatment. */
export const APPROVED_MASK_AUTHORITY_V1 = 'approved-mask-authority-v1' as const;
const DIGEST = /^[a-f0-9]{64}$/;
const FIXED_REGIONAL_BLUR_STD_DEV = 8;
const DESCRIPTOR_KEYS = ['version', 'authorityDigest', 'maskDigest', 'targetDigest', 'sourceDigest', 'projectDigest', 'documentDigest', 'intentFingerprint', 'proposalFingerprint', 'observationFingerprint', 'treatmentPolicyFingerprint', 'previewDigest', 'revision', 'generation', 'operation', 'remainingUses'] as const;

export interface ApprovedMaskAuthorityV1 {
  readonly version: typeof APPROVED_MASK_AUTHORITY_V1; readonly authorityDigest: string; readonly maskDigest: string; readonly targetDigest: string; readonly sourceDigest: string;
  readonly projectDigest: string; readonly documentDigest: string; readonly intentFingerprint: string; readonly proposalFingerprint: string; readonly observationFingerprint: string; readonly treatmentPolicyFingerprint: string; readonly previewDigest: string;
  readonly revision: number; readonly generation: number; readonly operation: Readonly<{ family: 'regional-gaussian-blur'; stdDevMin: number; stdDevMax: number }>; readonly remainingUses: 1;
}
export type ApprovedMaskHashV1 = (bytes: Uint8Array, width: number, height: number) => Promise<string>;
export interface ApprovedMaskCapabilityContextV1 {
  project: object; document: object; generation: number; revision: number; targetDigest: string; sourceDigest: string;
  projectDigest: string; documentDigest: string; intentFingerprint: string; proposalFingerprint: string;
  observationFingerprint: string; treatmentPolicyFingerprint: string; previewDigest: string;
  alpha8: Uint8Array; width: number; height: number; family: 'regional-gaussian-blur'; stdDev: number; hashMask: ApprovedMaskHashV1;
}
interface ReviewRecord { readonly project: object; readonly document: object; readonly descriptor: ApprovedMaskAuthorityV1; readonly mask: Uint8Array; readonly width: number; readonly height: number; readonly previewDigest: string; }
interface Capability { readonly project: object; readonly document: object; readonly generation: number; readonly revision: number; readonly targetDigest: string; readonly sourceDigest: string; readonly mask: Uint8Array; readonly width: number; readonly height: number; readonly descriptor: ApprovedMaskAuthorityV1; used: boolean; }
const capabilities = new WeakMap<object, Capability>();
const reviewTokens = new WeakMap<object, ReviewRecord>();

function isObject(value: unknown): value is object { return value !== null && (typeof value === 'object' || typeof value === 'function'); }
function isDigest(value: unknown): value is string { return typeof value === 'string' && DIGEST.test(value); }
function isSafeNonNegativeInteger(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
function isFiniteNumber(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
function dimensionsAreAllowed(width: unknown, height: unknown, byteLength: unknown): width is number { return Number.isSafeInteger(width) && Number.isSafeInteger(height) && Number.isSafeInteger(byteLength) && (width as number) >= 1 && (height as number) >= 1 && (width as number) <= SPATIAL_MASK_MAX_DIMENSION && (height as number) <= SPATIAL_MASK_MAX_DIMENSION && (width as number) * (height as number) <= SPATIAL_MASK_MAX_PIXELS && byteLength === (width as number) * (height as number); }
/** Agent-reviewed masks are deliberately stricter than human-authored masks.
 * A capability may only describe the exact binary alpha8 bytes it reviewed. */
function inspectMask(bytes: Uint8Array): boolean { let selected = 0; for (let index = 0; index < bytes.length; index += 1) { const value = bytes[index]!; if (value !== 0 && value !== 255) return false; if (value === 255) selected += 1; } return selected > 0 && selected < bytes.length && selected * 2 <= bytes.length; }
function equalBytes(left: Uint8Array, right: Uint8Array): boolean { if (left.length !== right.length) return false; for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false; return true; }
function descriptorsEqual(left: ApprovedMaskAuthorityV1, right: ApprovedMaskAuthorityV1): boolean { return left.authorityDigest === right.authorityDigest && left.maskDigest === right.maskDigest && left.targetDigest === right.targetDigest && left.sourceDigest === right.sourceDigest && left.projectDigest === right.projectDigest && left.documentDigest === right.documentDigest && left.intentFingerprint === right.intentFingerprint && left.proposalFingerprint === right.proposalFingerprint && left.observationFingerprint === right.observationFingerprint && left.treatmentPolicyFingerprint === right.treatmentPolicyFingerprint && left.previewDigest === right.previewDigest && left.revision === right.revision && left.generation === right.generation && left.operation.family === right.operation.family && left.operation.stdDevMin === right.operation.stdDevMin && left.operation.stdDevMax === right.operation.stdDevMax && left.remainingUses === right.remainingUses; }

/** Strictly parses a public correlation descriptor; parsed data grants no authority. */
export function parseApprovedMaskAuthorityV1(value: unknown): ApprovedMaskAuthorityV1 | null {
  const raw = readExactDataRecord(value, DESCRIPTOR_KEYS); if (!raw) return null;
  const operation = readExactDataRecord(raw.operation, ['family', 'stdDevMin', 'stdDevMax']); if (!operation) return null;
  if (raw.version !== APPROVED_MASK_AUTHORITY_V1 || !isDigest(raw.authorityDigest) || !isDigest(raw.maskDigest) || !isDigest(raw.targetDigest) || !isDigest(raw.sourceDigest) || !isDigest(raw.projectDigest) || !isDigest(raw.documentDigest) || !isDigest(raw.intentFingerprint) || !isDigest(raw.proposalFingerprint) || !isDigest(raw.observationFingerprint) || !isDigest(raw.treatmentPolicyFingerprint) || !isDigest(raw.previewDigest) || !isSafeNonNegativeInteger(raw.revision) || !isSafeNonNegativeInteger(raw.generation) || raw.remainingUses !== 1 || operation.family !== 'regional-gaussian-blur' || !isFiniteNumber(operation.stdDevMin) || !isFiniteNumber(operation.stdDevMax) || operation.stdDevMin !== FIXED_REGIONAL_BLUR_STD_DEV || operation.stdDevMax !== FIXED_REGIONAL_BLUR_STD_DEV) return null;
  return freezeDto({ version: APPROVED_MASK_AUTHORITY_V1, authorityDigest: raw.authorityDigest, maskDigest: raw.maskDigest, targetDigest: raw.targetDigest, sourceDigest: raw.sourceDigest, projectDigest: raw.projectDigest, documentDigest: raw.documentDigest, intentFingerprint: raw.intentFingerprint, proposalFingerprint: raw.proposalFingerprint, observationFingerprint: raw.observationFingerprint, treatmentPolicyFingerprint: raw.treatmentPolicyFingerprint, previewDigest: raw.previewDigest, revision: raw.revision, generation: raw.generation, operation: { family: 'regional-gaussian-blur', stdDevMin: operation.stdDevMin, stdDevMax: operation.stdDevMax }, remainingUses: 1 });
}

/** Domain-separated fingerprint of the public correlation descriptor. */
export async function digestMaskAuthorityV1(value: ApprovedMaskAuthorityV1): Promise<string> { const { authorityDigest: _authorityDigest, ...correlation } = value; return sha256Bytes(new TextEncoder().encode(JSON.stringify({ domain: 'gimpshop-web:approved-mask-authority-correlation:v1', descriptor: correlation }))); }

/** Intended only for the reviewed UI boundary after its exact human-result review succeeds. */
export async function mintApprovedMaskReviewTokenV1(input: { project: object; document: object; descriptor: unknown; alpha8: Uint8Array; width: number; height: number; previewDigest: string; hashMask: ApprovedMaskHashV1; }): Promise<object | null> {
  const descriptor = parseApprovedMaskAuthorityV1(input.descriptor);
  if (!descriptor || !isObject(input.project) || !isObject(input.document) || !(input.alpha8 instanceof Uint8Array) || !dimensionsAreAllowed(input.width, input.height, input.alpha8.byteLength) || !inspectMask(input.alpha8) || !isDigest(input.previewDigest) || input.previewDigest !== descriptor.previewDigest || typeof input.hashMask !== 'function') return null;
  const mask = new Uint8Array(input.alpha8);
  try { const [authorityDigest, maskDigest] = await Promise.all([digestMaskAuthorityV1(descriptor), input.hashMask(new Uint8Array(mask), input.width, input.height)]); if (authorityDigest !== descriptor.authorityDigest || !isDigest(maskDigest) || maskDigest !== descriptor.maskDigest) return null; } catch { return null; }
  const token = {}; reviewTokens.set(token, { project: input.project, document: input.document, descriptor, mask, width: input.width, height: input.height, previewDigest: input.previewDigest }); return token;
}

export async function mintApprovedMaskCapabilityV1(input: { trustedHumanReviewToken: object; project: object; document: object; descriptor: unknown; alpha8: Uint8Array; width: number; height: number; hashMask: ApprovedMaskHashV1; }): Promise<object | null> {
  if (!isObject(input.trustedHumanReviewToken)) return null;
  const review = reviewTokens.get(input.trustedHumanReviewToken); if (!review) return null;
  // A token can never be replayed, even when this attempted mint is invalid.
  reviewTokens.delete(input.trustedHumanReviewToken);
  const descriptor = parseApprovedMaskAuthorityV1(input.descriptor);
  if (!descriptor || !isObject(input.project) || !isObject(input.document) || review.project !== input.project || review.document !== input.document || !(input.alpha8 instanceof Uint8Array) || !dimensionsAreAllowed(input.width, input.height, input.alpha8.byteLength) || !inspectMask(input.alpha8) || typeof input.hashMask !== 'function' || !descriptorsEqual(descriptor, review.descriptor) || input.width !== review.width || input.height !== review.height || !equalBytes(input.alpha8, review.mask)) return null;
  const mask = new Uint8Array(input.alpha8);
  try { const [authorityDigest, maskDigest] = await Promise.all([digestMaskAuthorityV1(descriptor), input.hashMask(new Uint8Array(mask), input.width, input.height)]); if (authorityDigest !== descriptor.authorityDigest || !isDigest(maskDigest) || maskDigest !== descriptor.maskDigest) return null; } catch { return null; }
  const capability = {}; capabilities.set(capability, { project: input.project, document: input.document, generation: descriptor.generation, revision: descriptor.revision, targetDigest: descriptor.targetDigest, sourceDigest: descriptor.sourceDigest, mask, width: input.width, height: input.height, descriptor, used: false }); return capability;
}

export async function consumeApprovedMaskCapabilityV1(capability: object, context: ApprovedMaskCapabilityContextV1): Promise<boolean> {
  if (!isObject(capability)) return false; const record = capabilities.get(capability); if (!record || record.used) return false; record.used = true;
  try { if (!isObject(context.project) || !isObject(context.document) || record.project !== context.project || record.document !== context.document || record.generation !== context.generation || record.revision !== context.revision || record.targetDigest !== context.targetDigest || record.sourceDigest !== context.sourceDigest || record.descriptor.projectDigest !== context.projectDigest || record.descriptor.documentDigest !== context.documentDigest || record.descriptor.intentFingerprint !== context.intentFingerprint || record.descriptor.proposalFingerprint !== context.proposalFingerprint || record.descriptor.observationFingerprint !== context.observationFingerprint || record.descriptor.treatmentPolicyFingerprint !== context.treatmentPolicyFingerprint || record.descriptor.previewDigest !== context.previewDigest || !(context.alpha8 instanceof Uint8Array) || !dimensionsAreAllowed(context.width, context.height, context.alpha8.byteLength) || !inspectMask(context.alpha8) || record.width !== context.width || record.height !== context.height || record.descriptor.operation.family !== context.family || !Number.isFinite(context.stdDev) || context.stdDev < record.descriptor.operation.stdDevMin || context.stdDev > record.descriptor.operation.stdDevMax || typeof context.hashMask !== 'function' || !equalBytes(record.mask, context.alpha8)) return false; const mask = new Uint8Array(context.alpha8); const maskDigest = await context.hashMask(mask, context.width, context.height); return isDigest(maskDigest) && maskDigest === record.descriptor.maskDigest; } catch { return false; }
}
export function revokeApprovedMaskCapabilityV1(capability: object): void { if (!isObject(capability)) return; const record = capabilities.get(capability); if (record) record.used = true; }

/**
 * A separate, deliberately narrower authority for the local segmentation
 * background complement.  The reviewed/stored bytes are always the subject
 * mask; polarity is private capability state, never a request flag.
 */
export const APPROVED_MASK_AUTHORITY_V2 = 'approved-mask-authority-v2' as const;
export interface ApprovedMaskAuthorityV2 {
  readonly version: typeof APPROVED_MASK_AUTHORITY_V2; readonly authorityDigest: string;
  readonly storedSubjectMaskDigest: string; readonly acceptedProvenanceDigest: string;
  readonly targetDigest: string; readonly sourceDigest: string; readonly candidateSourceDigest: string; readonly previewDigest: string;
  /** Binding of the opaque accepted local candidate, distinct from the transient canvas revision. */
  readonly candidateDocumentId: string; readonly candidateRevision: number; readonly candidateGeneration: number; readonly candidateWidth: number; readonly candidateHeight: number;
  readonly revision: number; readonly generation: number; readonly operation: Readonly<{ family: 'regional-gaussian-blur'; stdDev: 8; polarity: 'stored-subject-to-background-complement-v1' }>; readonly remainingUses: 1;
}
export interface ApprovedMaskCapabilityContextV2 {
  project: object; document: object; generation: number; revision: number; targetDigest: string; sourceDigest: string; previewDigest: string;
  alpha8: Uint8Array; width: number; height: number; family: 'regional-gaussian-blur'; stdDev: 8; acceptedProvenanceDigest: string; hashMask: ApprovedMaskHashV1;
}
interface CapabilityV2 { readonly project: object; readonly document: object; readonly descriptor: ApprovedMaskAuthorityV2; readonly mask: Uint8Array; readonly width: number; readonly height: number; used: boolean; }
interface ReviewRecordV2 extends CapabilityV2 {}
const capabilitiesV2 = new WeakMap<object, CapabilityV2>();
const reviewTokensV2 = new WeakMap<object, ReviewRecordV2>();
const V2_KEYS = ['version', 'authorityDigest', 'storedSubjectMaskDigest', 'acceptedProvenanceDigest', 'targetDigest', 'sourceDigest', 'candidateSourceDigest', 'previewDigest', 'candidateDocumentId', 'candidateRevision', 'candidateGeneration', 'candidateWidth', 'candidateHeight', 'revision', 'generation', 'operation', 'remainingUses'] as const;
function parseV2(value: unknown): ApprovedMaskAuthorityV2 | null {
  const raw = readExactDataRecord(value, V2_KEYS); const operation = raw && readExactDataRecord(raw.operation, ['family', 'stdDev', 'polarity']);
  if (!raw || !operation) return null;
  const width = raw.candidateWidth, height = raw.candidateHeight;
  if (raw.version !== APPROVED_MASK_AUTHORITY_V2 || !isDigest(raw.authorityDigest) || !isDigest(raw.storedSubjectMaskDigest) || !isDigest(raw.acceptedProvenanceDigest) || !isDigest(raw.targetDigest) || !isDigest(raw.sourceDigest) || !isDigest(raw.candidateSourceDigest) || !isDigest(raw.previewDigest) || typeof raw.candidateDocumentId !== 'string' || raw.candidateDocumentId.length === 0 || !isSafeNonNegativeInteger(raw.candidateRevision) || !isSafeNonNegativeInteger(raw.candidateGeneration) || typeof width !== 'number' || typeof height !== 'number' || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || !dimensionsAreAllowed(width, height, width * height) || !isSafeNonNegativeInteger(raw.revision) || !isSafeNonNegativeInteger(raw.generation) || raw.remainingUses !== 1 || operation.family !== 'regional-gaussian-blur' || operation.stdDev !== 8 || operation.polarity !== 'stored-subject-to-background-complement-v1') return null;
  return freezeDto({ version: APPROVED_MASK_AUTHORITY_V2, authorityDigest: raw.authorityDigest, storedSubjectMaskDigest: raw.storedSubjectMaskDigest, acceptedProvenanceDigest: raw.acceptedProvenanceDigest, targetDigest: raw.targetDigest, sourceDigest: raw.sourceDigest, candidateSourceDigest: raw.candidateSourceDigest, previewDigest: raw.previewDigest, candidateDocumentId: raw.candidateDocumentId, candidateRevision: raw.candidateRevision, candidateGeneration: raw.candidateGeneration, candidateWidth: width, candidateHeight: height, revision: raw.revision, generation: raw.generation, operation: { family: 'regional-gaussian-blur', stdDev: 8, polarity: 'stored-subject-to-background-complement-v1' }, remainingUses: 1 });
}
export const parseApprovedMaskAuthorityV2 = parseV2;
export async function digestMaskAuthorityV2(value: ApprovedMaskAuthorityV2): Promise<string> { const { authorityDigest: _authorityDigest, ...descriptor } = value; return sha256Bytes(new TextEncoder().encode(canonicalStableJson({ domain: 'gimpshop-web:approved-mask-authority-correlation:v2', descriptor }, AUTOMATION_CORE_BUDGETS.parser))); }
function descriptorsEqualV2(left: ApprovedMaskAuthorityV2, right: ApprovedMaskAuthorityV2): boolean { return left.authorityDigest === right.authorityDigest && left.storedSubjectMaskDigest === right.storedSubjectMaskDigest && left.acceptedProvenanceDigest === right.acceptedProvenanceDigest && left.targetDigest === right.targetDigest && left.sourceDigest === right.sourceDigest && left.candidateSourceDigest === right.candidateSourceDigest && left.previewDigest === right.previewDigest && left.candidateDocumentId === right.candidateDocumentId && left.candidateRevision === right.candidateRevision && left.candidateGeneration === right.candidateGeneration && left.candidateWidth === right.candidateWidth && left.candidateHeight === right.candidateHeight && left.revision === right.revision && left.generation === right.generation && left.remainingUses === right.remainingUses && left.operation.family === right.operation.family && left.operation.stdDev === right.operation.stdDev && left.operation.polarity === right.operation.polarity; }
/** Only the accepted local-segmentation boundary may mint this review token. */
export async function mintApprovedMaskReviewTokenV2(input: { acceptedSegmentation: AcceptedLocalSegmentationMask; authorityPhase: 'preview' | 'commit'; source: object; project: object; document: object; descriptor: unknown; alpha8: Uint8Array; width: number; height: number; previewDigest: string; hashMask: ApprovedMaskHashV1 }): Promise<object | null> {
  const descriptor = parseV2(input.descriptor);
  if (!descriptor || !isObject(input.project) || !isObject(input.document) || !(input.alpha8 instanceof Uint8Array) || !dimensionsAreAllowed(input.width, input.height, input.alpha8.byteLength) || !inspectMask(input.alpha8) || input.previewDigest !== descriptor.previewDigest || !isDigest(input.previewDigest) || typeof input.hashMask !== 'function') return null;
  if (!await consumeAcceptedLocalSegmentationBackgroundAuthority({ accepted: input.acceptedSegmentation, phase: input.authorityPhase, source: input.source, document: input.document, documentId: descriptor.candidateDocumentId, sourceDigest: descriptor.candidateSourceDigest, candidateRevision: descriptor.candidateRevision, candidateGeneration: descriptor.candidateGeneration, width: descriptor.candidateWidth, height: descriptor.candidateHeight, acceptedProvenanceDigest: descriptor.acceptedProvenanceDigest, alpha8: input.alpha8 })) return null;
  const mask = new Uint8Array(input.alpha8);
  // Do not resolve an ordinary Promise.all array while a hostile inherited
  // `then` could be present. The opaque authority itself is null-prototype;
  // keep this bridge equally prototype-safe.
  try { const digest = await digestMaskAuthorityV2(descriptor); const maskDigest = await input.hashMask(mask, input.width, input.height); if (digest !== descriptor.authorityDigest || maskDigest !== descriptor.storedSubjectMaskDigest) return null; } catch { return null; }
  const token = Object.create(null) as object; reviewTokensV2.set(token, { project: input.project, document: input.document, descriptor, mask, width: input.width, height: input.height, used: false }); return token;
}
export async function mintApprovedMaskCapabilityV2(input: { trustedHumanReviewToken: object; project: object; document: object; descriptor: unknown; alpha8: Uint8Array; width: number; height: number; hashMask: ApprovedMaskHashV1 }): Promise<object | null> {
  const review = isObject(input.trustedHumanReviewToken) ? reviewTokensV2.get(input.trustedHumanReviewToken) : undefined;
  if (!review || review.used) return null; review.used = true; reviewTokensV2.delete(input.trustedHumanReviewToken);
  const descriptor = parseV2(input.descriptor);
  if (!descriptor || review.project !== input.project || review.document !== input.document || !(input.alpha8 instanceof Uint8Array) || input.width !== review.width || input.height !== review.height || !equalBytes(input.alpha8, review.mask) || typeof input.hashMask !== 'function' || !descriptorsEqualV2(descriptor, review.descriptor)) return null;
  try { const maskDigest = await input.hashMask(input.alpha8, input.width, input.height); if (maskDigest !== descriptor.storedSubjectMaskDigest) return null; } catch { return null; }
  const capability = Object.create(null) as object; capabilitiesV2.set(capability, { ...review, descriptor, mask: new Uint8Array(input.alpha8), used: false }); return capability;
}
/** Returns polarity only after consuming the opaque, exact, one-use capability. */
export async function consumeApprovedMaskCapabilityV2(capability: object, context: ApprovedMaskCapabilityContextV2): Promise<'background-complement' | null> {
  const record = isObject(capability) ? capabilitiesV2.get(capability) : undefined;
  if (!record || record.used) return null; record.used = true;
  try {
    const d = record.descriptor;
    if (record.project !== context.project || record.document !== context.document || d.generation !== context.generation || d.revision !== context.revision || d.targetDigest !== context.targetDigest || d.sourceDigest !== context.sourceDigest || d.previewDigest !== context.previewDigest || d.acceptedProvenanceDigest !== context.acceptedProvenanceDigest || context.family !== 'regional-gaussian-blur' || context.stdDev !== 8 || !(context.alpha8 instanceof Uint8Array) || context.width !== record.width || context.height !== record.height || !equalBytes(context.alpha8, record.mask) || typeof context.hashMask !== 'function') return null;
    return (await context.hashMask(context.alpha8, context.width, context.height)) === d.storedSubjectMaskDigest ? 'background-complement' : null;
  } catch { return null; }
}
export function revokeApprovedMaskCapabilityV2(capability: object): void { const record = isObject(capability) ? capabilitiesV2.get(capability) : undefined; if (record) record.used = true; }
