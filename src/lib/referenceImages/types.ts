/**
 * Closed, device-local persistence contracts for generated reference images.
 *
 * These records intentionally have no extension metadata. In particular, they
 * cannot carry prompts, goals, provider request/response bodies, endpoints,
 * credentials, data URLs, or arbitrary caller-defined values.
 */

import { isRecord } from '@/lib/guards';

export const GENERATED_REFERENCE_SCHEMA_VERSION = 1 as const;
export const GENERATION_RECEIPT_SCHEMA_VERSION = 2 as const;
export const GENERATED_REFERENCE_CANONICALIZATION = 'pixel-only-png-v1' as const;

export const GENERATED_REFERENCE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export type GeneratedReferenceMime = (typeof GENERATED_REFERENCE_MIME_TYPES)[number];

export const GENERATION_RECEIPT_STATES = [
  'prepared',
  'dispatching',
  'succeeded',
  // Preparation ended before a dispatch fence was claimed (v1-compatible).
  'failed-before-dispatch',
  // A fence was claimed, but the caller proves no provider request was sent.
  'failed-before-provider',
  'failed-response',
  'uncertain',
  'cancelled-before-dispatch',
] as const;

export type GenerationReceiptState = (typeof GENERATION_RECEIPT_STATES)[number];
export type LegacyGenerationReceiptState = Exclude<
  GenerationReceiptState,
  'failed-before-provider'
>;

/**
 * Closed operational categories. These are intentionally terse and must never
 * be replaced with raw Error messages or provider response text.
 */
export const GENERATION_FAILURE_CODES = [
  'invalid-request',
  'dispatch-unavailable',
  'provider-rejected',
  'provider-timeout',
  'response-invalid',
  'response-oversize',
  'storage-failed',
] as const;

export type GenerationFailureCode = (typeof GENERATION_FAILURE_CODES)[number];

export const GENERATED_REFERENCE_CAPABILITIES = [
  'text-to-image',
  'image-edit',
  'image-variation',
] as const;
export type GeneratedReferenceCapability =
  (typeof GENERATED_REFERENCE_CAPABILITIES)[number];

export const GENERATED_REFERENCE_SOURCE_ROLES = [
  'source-image',
  'mask',
  'style-reference',
  'composition-reference',
] as const;
export type GeneratedReferenceSourceRole =
  (typeof GENERATED_REFERENCE_SOURCE_ROLES)[number];

export interface GeneratedReferenceSourceDescriptor {
  role: GeneratedReferenceSourceRole;
  sha256: string;
  mime: GeneratedReferenceMime;
  byteLength: number;
}

/**
 * Closed set of output-affecting request controls. Provider integrations must
 * map their request into this shape before preparation; no arbitrary bag is
 * permitted.
 */
export interface GeneratedReferenceOutputParameters {
  schemaVersion: 1;
  mime: GeneratedReferenceMime;
  width: number;
  height: number;
  quality: 'auto' | 'standard' | 'high';
  style: 'auto' | 'natural' | 'vivid';
  background: 'auto' | 'opaque' | 'transparent';
  colorSpace: 'srgb' | 'display-p3';
  seed: number | null;
}

export interface GeneratedReferenceRequestBinding {
  schemaVersion: 1;
  capability: GeneratedReferenceCapability;
  provider: string;
  model: string;
  promptSha256: string;
  /** Ordered because source order may affect provider output. */
  sources: GeneratedReferenceSourceDescriptor[];
  output: GeneratedReferenceOutputParameters;
}

export interface GeneratedReferenceObjectRecord {
  schemaVersion: 1;
  sha256: string;
  blob: Blob;
  byteLength: number;
  /** Persisted objects are always decoded, metadata-free pixel PNGs. */
  mime: 'image/png';
  width: number;
  height: number;
  createdAt: number;
}

export interface GeneratedReferenceProvenance {
  schemaVersion: 1;
  receiptId: string;
  requestFingerprint: string;
  providerRequestId: string | null;
  /** Complete ordered request contract, including duplicate source hashes. */
  binding: GeneratedReferenceRequestBinding;
  generatedAt: number;
  canonicalization: typeof GENERATED_REFERENCE_CANONICALIZATION;
}

export interface GeneratedReferenceCandidateRecord {
  schemaVersion: 1;
  id: string;
  assetSha256: string;
  projectId: string | null;
  displayName: string;
  createdAt: number;
  lastAccessedAt: number;
  /** `null` is the durable "keep" marker. */
  expiresAt: number | null;
  provenance: GeneratedReferenceProvenance;
}

/**
 * Legacy receipt contract. It remains readable byte-for-byte so upgrading the
 * isolated IndexedDB does not require a destructive data rewrite. Legacy
 * receipts have no trustworthy project lineage and therefore never appear in
 * project-scoped recovery queries.
 */
export interface GenerationReceiptRecordV1 {
  schemaVersion: 1;
  id: string;
  idempotencyKey: string;
  candidateId: string;
  binding: GeneratedReferenceRequestBinding;
  requestFingerprint: string;
  state: LegacyGenerationReceiptState;
  createdAt: number;
  updatedAt: number;
  dispatchedAt: number | null;
  /** Dispatch deadline, retained on `uncertain` as the audit boundary. */
  uncertainAfter: number | null;
  /** High-entropy dispatch fence; retained on every post-dispatch state. */
  attemptToken: string | null;
  providerRequestId: string | null;
  failureCode: GenerationFailureCode | null;
  assetSha256: string | null;
}

/**
 * Current receipt contract. `projectId` and `predecessorReceiptId` are the only
 * lineage fields: they deliberately cannot carry prompts, pixels, endpoints,
 * credentials, or provider response bodies.
 */
export interface GenerationReceiptRecordV2 {
  schemaVersion: 2;
  id: string;
  idempotencyKey: string;
  candidateId: string;
  projectId: string;
  predecessorReceiptId: string | null;
  binding: GeneratedReferenceRequestBinding;
  requestFingerprint: string;
  state: GenerationReceiptState;
  createdAt: number;
  updatedAt: number;
  dispatchedAt: number | null;
  /** Dispatch deadline, retained on `uncertain` as the audit boundary. */
  uncertainAfter: number | null;
  /** High-entropy dispatch fence; retained on every post-dispatch state. */
  attemptToken: string | null;
  providerRequestId: string | null;
  failureCode: GenerationFailureCode | null;
  assetSha256: string | null;
}

export type GenerationReceiptRecord =
  | GenerationReceiptRecordV1
  | GenerationReceiptRecordV2;

export interface GenerationReceiptPreparation {
  id?: string;
  idempotencyKey: string;
  candidateId: string;
  projectId: string;
  binding: GeneratedReferenceRequestBinding;
}

export type GenerationReceiptTransition =
  | {
      state: 'failed-before-dispatch';
      failureCode: Extract<
        GenerationFailureCode,
        'invalid-request' | 'dispatch-unavailable' | 'storage-failed'
      >;
    }
  | {
      state: 'failed-response';
      failureCode: Exclude<GenerationFailureCode, 'dispatch-unavailable'>;
    }
  | {
      state: 'failed-before-provider';
      failureCode: Extract<
        GenerationFailureCode,
        'invalid-request' | 'dispatch-unavailable'
      >;
    }
  | {
      state: 'uncertain';
    }
  | {
      state: 'cancelled-before-dispatch';
    };

export interface GeneratedReferenceCandidateDraft {
  id: string;
  projectId: string | null;
  displayName: string;
  expiresAt: number | null;
  provenance: GeneratedReferenceProvenance;
}

const MIME_SET = new Set<string>(GENERATED_REFERENCE_MIME_TYPES);
const RECEIPT_STATE_SET = new Set<string>(GENERATION_RECEIPT_STATES);
const LEGACY_RECEIPT_STATE_SET = new Set<string>(
  GENERATION_RECEIPT_STATES.filter((state) => state !== 'failed-before-provider'),
);
const FAILURE_CODE_SET = new Set<string>(GENERATION_FAILURE_CODES);
const CAPABILITY_SET = new Set<string>(GENERATED_REFERENCE_CAPABILITIES);
const SOURCE_ROLE_SET = new Set<string>(GENERATED_REFERENCE_SOURCE_ROLES);
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const ATTEMPT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;
const OPAQUE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@/+~-]*$/;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;
const FORBIDDEN_STRING_PATTERN =
  /(?:\bdata:|\bblob:|\bhttps?:\/\/|\bBearer\s+|\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|secret|credential|prompt|goal|request[_-]?body|response[_-]?body|endpoint)\b)/i;
const EMBEDDED_CREDENTIAL_PATTERN =
  /(?:\bsk-[A-Za-z0-9_-]{12,}|\b(?:sk|rk)_live_[A-Za-z0-9]{16,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9_]{20,}|\bxox[baprs]-[A-Za-z0-9-]{20,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b)/;
const BASE64_LIKE_PATTERN = /^(?:[A-Za-z0-9+/]{4}){32,}(?:==|=)?$/;

function hasPlainPrototype(value: Record<string, unknown>): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === expected.length && actual.every((key) => expected.includes(key));
}

function isSafeInteger(value: unknown, minimum = 0): value is number {
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && value >= minimum;
}

function isBoundedOpaqueId(value: unknown, maximumLength = 256): value is string {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= maximumLength
    && OPAQUE_ID_PATTERN.test(value)
    && !value.includes('://')
    && !FORBIDDEN_STRING_PATTERN.test(value)
    && !EMBEDDED_CREDENTIAL_PATTERN.test(value)
    && !BASE64_LIKE_PATTERN.test(value);
}

function isBoundedDisplayText(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= 160
    && value.trim() === value
    && !CONTROL_CHARACTER_PATTERN.test(value)
    && !FORBIDDEN_STRING_PATTERN.test(value)
    && !EMBEDDED_CREDENTIAL_PATTERN.test(value)
    && !BASE64_LIKE_PATTERN.test(value);
}

export function isGeneratedReferenceSha256(value: unknown): value is string {
  return typeof value === 'string' && SHA256_PATTERN.test(value);
}

export function isGeneratedReferenceMime(value: unknown): value is GeneratedReferenceMime {
  return typeof value === 'string' && MIME_SET.has(value);
}

export function isGeneratedReferenceId(value: unknown): value is string {
  return isBoundedOpaqueId(value, 256);
}

export function isGeneratedReferenceProjectId(value: unknown): value is string {
  return isBoundedOpaqueId(value, 256);
}

export function isGeneratedReferenceProvider(value: unknown): value is string {
  return isBoundedOpaqueId(value, 128);
}

export function isGeneratedReferenceModel(value: unknown): value is string {
  return isBoundedOpaqueId(value, 192);
}

export function isGeneratedReferenceDisplayName(value: unknown): value is string {
  return isBoundedDisplayText(value);
}

export function isGenerationProviderRequestId(value: unknown): value is string {
  return isBoundedOpaqueId(value, 256);
}

export function isGeneratedReferenceTimestamp(value: unknown): value is number {
  return isSafeInteger(value);
}

export function isGenerationAttemptToken(value: unknown): value is string {
  return typeof value === 'string' && ATTEMPT_TOKEN_PATTERN.test(value);
}

export function decodeGeneratedReferenceSourceDescriptor(
  value: unknown,
): GeneratedReferenceSourceDescriptor | null {
  if (!isRecord(value) || !hasPlainPrototype(value) || !hasExactKeys(value, [
    'role',
    'sha256',
    'mime',
    'byteLength',
  ])) return null;
  if (typeof value.role !== 'string'
    || !SOURCE_ROLE_SET.has(value.role)
    || !isGeneratedReferenceSha256(value.sha256)
    || !isGeneratedReferenceMime(value.mime)
    || !isSafeInteger(value.byteLength, 1)
    || value.byteLength > 100 * 1024 * 1024) return null;
  return {
    role: value.role as GeneratedReferenceSourceRole,
    sha256: value.sha256,
    mime: value.mime,
    byteLength: value.byteLength,
  };
}

export function decodeGeneratedReferenceOutputParameters(
  value: unknown,
): GeneratedReferenceOutputParameters | null {
  if (!isRecord(value) || !hasPlainPrototype(value) || !hasExactKeys(value, [
    'schemaVersion',
    'mime',
    'width',
    'height',
    'quality',
    'style',
    'background',
    'colorSpace',
    'seed',
  ])) return null;
  if (value.schemaVersion !== 1
    || !isGeneratedReferenceMime(value.mime)
    || !isSafeInteger(value.width, 1)
    || !isSafeInteger(value.height, 1)
    || value.width > 16_384
    || value.height > 16_384
    || value.width * value.height > 64_000_000
    || !['auto', 'standard', 'high'].includes(String(value.quality))
    || !['auto', 'natural', 'vivid'].includes(String(value.style))
    || !['auto', 'opaque', 'transparent'].includes(String(value.background))
    || !['srgb', 'display-p3'].includes(String(value.colorSpace))
    || !(value.seed === null || (
      isSafeInteger(value.seed) && value.seed <= 0xffffffff
    ))) return null;
  return {
    schemaVersion: 1,
    mime: value.mime,
    width: value.width,
    height: value.height,
    quality: value.quality as GeneratedReferenceOutputParameters['quality'],
    style: value.style as GeneratedReferenceOutputParameters['style'],
    background: value.background as GeneratedReferenceOutputParameters['background'],
    colorSpace: value.colorSpace as GeneratedReferenceOutputParameters['colorSpace'],
    seed: value.seed,
  };
}

export function decodeGeneratedReferenceRequestBinding(
  value: unknown,
): GeneratedReferenceRequestBinding | null {
  if (!isRecord(value) || !hasPlainPrototype(value) || !hasExactKeys(value, [
    'schemaVersion',
    'capability',
    'provider',
    'model',
    'promptSha256',
    'sources',
    'output',
  ])) return null;
  if (value.schemaVersion !== 1
    || typeof value.capability !== 'string'
    || !CAPABILITY_SET.has(value.capability)
    || !isGeneratedReferenceProvider(value.provider)
    || !isGeneratedReferenceModel(value.model)
    || !isGeneratedReferenceSha256(value.promptSha256)
    || !Array.isArray(value.sources)
    || value.sources.length > 16) return null;
  const sources = value.sources.map(decodeGeneratedReferenceSourceDescriptor);
  const output = decodeGeneratedReferenceOutputParameters(value.output);
  if (sources.some((source) => source === null) || output === null) return null;
  return {
    schemaVersion: 1,
    capability: value.capability as GeneratedReferenceCapability,
    provider: value.provider,
    model: value.model,
    promptSha256: value.promptSha256,
    sources: sources as GeneratedReferenceSourceDescriptor[],
    output,
  };
}

export function decodeGeneratedReferenceProvenance(
  value: unknown,
): GeneratedReferenceProvenance | null {
  if (!isRecord(value) || !hasPlainPrototype(value) || !hasExactKeys(value, [
    'schemaVersion',
    'receiptId',
    'requestFingerprint',
    'providerRequestId',
    'binding',
    'generatedAt',
    'canonicalization',
  ])) return null;
  const binding = decodeGeneratedReferenceRequestBinding(value.binding);
  if (value.schemaVersion !== GENERATED_REFERENCE_SCHEMA_VERSION
    || !isGeneratedReferenceId(value.receiptId)
    || !isGeneratedReferenceSha256(value.requestFingerprint)
    || !(value.providerRequestId === null
      || isGenerationProviderRequestId(value.providerRequestId))
    || binding === null
    || !isGeneratedReferenceTimestamp(value.generatedAt)
    || value.canonicalization !== GENERATED_REFERENCE_CANONICALIZATION) return null;
  return {
    schemaVersion: 1,
    receiptId: value.receiptId,
    requestFingerprint: value.requestFingerprint,
    providerRequestId: value.providerRequestId,
    binding,
    generatedAt: value.generatedAt,
    canonicalization: GENERATED_REFERENCE_CANONICALIZATION,
  };
}

export interface GeneratedReferenceObjectCodecLimits {
  maxByteLength: number;
  maxDimension: number;
  maxPixels: number;
}

export function decodeGeneratedReferenceObject(
  value: unknown,
  limits: GeneratedReferenceObjectCodecLimits,
): GeneratedReferenceObjectRecord | null {
  if (!isRecord(value) || !hasPlainPrototype(value) || !hasExactKeys(value, [
    'schemaVersion',
    'sha256',
    'blob',
    'byteLength',
    'mime',
    'width',
    'height',
    'createdAt',
  ])) return null;
  if (value.schemaVersion !== GENERATED_REFERENCE_SCHEMA_VERSION
    || !isGeneratedReferenceSha256(value.sha256)
    || typeof Blob === 'undefined'
    || !(value.blob instanceof Blob)
    || !isSafeInteger(value.byteLength, 1)
    || value.byteLength > limits.maxByteLength
    || value.blob.size !== value.byteLength
    || value.mime !== 'image/png'
    || value.blob.type !== 'image/png'
    || !isSafeInteger(value.width, 1)
    || !isSafeInteger(value.height, 1)
    || value.width > limits.maxDimension
    || value.height > limits.maxDimension
    || value.width * value.height > limits.maxPixels
    || !isGeneratedReferenceTimestamp(value.createdAt)) return null;
  return {
    schemaVersion: 1,
    sha256: value.sha256,
    blob: value.blob,
    byteLength: value.byteLength,
    mime: 'image/png',
    width: value.width,
    height: value.height,
    createdAt: value.createdAt,
  };
}

export function decodeGeneratedReferenceCandidate(
  value: unknown,
): GeneratedReferenceCandidateRecord | null {
  if (!isRecord(value) || !hasPlainPrototype(value) || !hasExactKeys(value, [
    'schemaVersion',
    'id',
    'assetSha256',
    'projectId',
    'displayName',
    'createdAt',
    'lastAccessedAt',
    'expiresAt',
    'provenance',
  ])) return null;
  const provenance = decodeGeneratedReferenceProvenance(value.provenance);
  if (value.schemaVersion !== GENERATED_REFERENCE_SCHEMA_VERSION
    || !isGeneratedReferenceId(value.id)
    || !isGeneratedReferenceSha256(value.assetSha256)
    || !(value.projectId === null || isGeneratedReferenceProjectId(value.projectId))
    || !isGeneratedReferenceDisplayName(value.displayName)
    || !isGeneratedReferenceTimestamp(value.createdAt)
    || !isGeneratedReferenceTimestamp(value.lastAccessedAt)
    || value.lastAccessedAt < value.createdAt
    || !(value.expiresAt === null || (
      isGeneratedReferenceTimestamp(value.expiresAt)
      && value.expiresAt >= value.createdAt
    ))
    || provenance === null) return null;
  return {
    schemaVersion: 1,
    id: value.id,
    assetSha256: value.assetSha256,
    projectId: value.projectId,
    displayName: value.displayName,
    createdAt: value.createdAt,
    lastAccessedAt: value.lastAccessedAt,
    expiresAt: value.expiresAt,
    provenance,
  };
}

function receiptStateFieldsAreValid(
  value: Record<string, unknown>,
  schemaVersion: 1 | 2,
): boolean {
  const state = value.state;
  const states = schemaVersion === 1 ? LEGACY_RECEIPT_STATE_SET : RECEIPT_STATE_SET;
  if (typeof state !== 'string' || !states.has(state)) return false;
  const requestIdValid = value.providerRequestId === null
    || isGenerationProviderRequestId(value.providerRequestId);
  if (!requestIdValid) return false;
  const hasDispatchFence = isGeneratedReferenceTimestamp(value.dispatchedAt)
    && (value.dispatchedAt as number) >= (value.createdAt as number)
    && (value.dispatchedAt as number) <= (value.updatedAt as number)
    && isGenerationAttemptToken(value.attemptToken);
  const hasNoDispatchFence = value.dispatchedAt === null && value.attemptToken === null;

  switch (state as GenerationReceiptState) {
    case 'prepared':
      return hasNoDispatchFence
        && value.uncertainAfter === null
        && value.providerRequestId === null
        && value.failureCode === null
        && value.assetSha256 === null;
    case 'dispatching':
      return hasDispatchFence
        && isGeneratedReferenceTimestamp(value.uncertainAfter)
        && (value.uncertainAfter as number) >= (value.dispatchedAt as number)
        && value.failureCode === null
        && value.assetSha256 === null;
    case 'succeeded':
      return hasDispatchFence
        && value.uncertainAfter === null
        && value.failureCode === null
        && isGeneratedReferenceSha256(value.assetSha256);
    case 'failed-before-dispatch':
      return hasNoDispatchFence
        && value.uncertainAfter === null
        && value.providerRequestId === null
        && ['invalid-request', 'dispatch-unavailable', 'storage-failed'].includes(
          String(value.failureCode),
        )
        && value.assetSha256 === null;
    case 'failed-before-provider':
      return schemaVersion === 2
        && hasDispatchFence
        && value.uncertainAfter === null
        && value.providerRequestId === null
        && ['invalid-request', 'dispatch-unavailable'].includes(
          String(value.failureCode),
        )
        && value.assetSha256 === null;
    case 'failed-response':
      return hasDispatchFence
        && value.uncertainAfter === null
        && typeof value.failureCode === 'string'
        && FAILURE_CODE_SET.has(value.failureCode)
        && value.failureCode !== 'dispatch-unavailable'
        && value.assetSha256 === null;
    case 'uncertain':
      return hasDispatchFence
        && isGeneratedReferenceTimestamp(value.uncertainAfter)
        && (value.uncertainAfter as number) >= (value.dispatchedAt as number)
        && value.failureCode === null
        && value.assetSha256 === null;
    case 'cancelled-before-dispatch':
      return hasNoDispatchFence
        && value.uncertainAfter === null
        && value.providerRequestId === null
        && value.failureCode === null
        && value.assetSha256 === null;
  }
}

export function decodeGenerationReceipt(value: unknown): GenerationReceiptRecord | null {
  if (!isRecord(value) || !hasPlainPrototype(value)) return null;
  const commonKeys = [
    'schemaVersion',
    'id',
    'idempotencyKey',
    'candidateId',
    'binding',
    'requestFingerprint',
    'state',
    'createdAt',
    'updatedAt',
    'dispatchedAt',
    'uncertainAfter',
    'attemptToken',
    'providerRequestId',
    'failureCode',
    'assetSha256',
  ];
  const schemaVersion = value.schemaVersion;
  if (schemaVersion === 1) {
    if (!hasExactKeys(value, commonKeys)) return null;
  } else if (schemaVersion === GENERATION_RECEIPT_SCHEMA_VERSION) {
    if (!hasExactKeys(value, [
      ...commonKeys,
      'projectId',
      'predecessorReceiptId',
    ])) return null;
    if (!isGeneratedReferenceProjectId(value.projectId)
      || !(value.predecessorReceiptId === null
        || isGeneratedReferenceId(value.predecessorReceiptId))
      || value.predecessorReceiptId === value.id) return null;
  } else {
    return null;
  }
  if (!isGeneratedReferenceId(value.id)
    || !isGeneratedReferenceId(value.idempotencyKey)
    || !isGeneratedReferenceId(value.candidateId)
    || !isGeneratedReferenceSha256(value.requestFingerprint)
    || !isGeneratedReferenceTimestamp(value.createdAt)
    || !isGeneratedReferenceTimestamp(value.updatedAt)
    || value.updatedAt < value.createdAt
    || !receiptStateFieldsAreValid(value, schemaVersion)) return null;
  const binding = decodeGeneratedReferenceRequestBinding(value.binding);
  if (!binding) return null;
  const common = {
    id: value.id,
    idempotencyKey: value.idempotencyKey,
    candidateId: value.candidateId,
    binding,
    requestFingerprint: value.requestFingerprint,
    state: value.state as GenerationReceiptState,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    dispatchedAt: value.dispatchedAt as number | null,
    uncertainAfter: value.uncertainAfter as number | null,
    attemptToken: value.attemptToken as string | null,
    providerRequestId: value.providerRequestId as string | null,
    failureCode: value.failureCode as GenerationFailureCode | null,
    assetSha256: value.assetSha256 as string | null,
  };
  if (schemaVersion === 1) {
    return {
      schemaVersion: 1,
      ...common,
      state: value.state as LegacyGenerationReceiptState,
    };
  }
  return {
    schemaVersion: 2,
    ...common,
    projectId: value.projectId as string,
    predecessorReceiptId: value.predecessorReceiptId as string | null,
  };
}

export function assertGeneratedReferenceCandidateDraft(
  value: GeneratedReferenceCandidateDraft,
): GeneratedReferenceCandidateDraft {
  const keys = Object.keys(value);
  if (keys.length !== 5 || !keys.every((key) => [
    'id',
    'projectId',
    'displayName',
    'expiresAt',
    'provenance',
  ].includes(key))) {
    throw new Error('Generated reference candidate metadata contains unknown fields.');
  }
  const synthetic: GeneratedReferenceCandidateRecord = {
    schemaVersion: 1,
    id: value.id,
    assetSha256: '0'.repeat(64),
    projectId: value.projectId,
    displayName: value.displayName,
    createdAt: 0,
    lastAccessedAt: 0,
    expiresAt: value.expiresAt,
    provenance: value.provenance,
  };
  const decoded = decodeGeneratedReferenceCandidate(synthetic);
  if (!decoded) {
    throw new Error('Generated reference candidate metadata is invalid or forbidden.');
  }
  return {
    id: decoded.id,
    projectId: decoded.projectId,
    displayName: decoded.displayName,
    expiresAt: decoded.expiresAt,
    provenance: decoded.provenance,
  };
}

export function assertGenerationReceiptPreparation(
  value: GenerationReceiptPreparation,
): GenerationReceiptPreparation {
  const expectedKeys = value.id === undefined
    ? ['idempotencyKey', 'candidateId', 'projectId', 'binding']
    : ['id', 'idempotencyKey', 'candidateId', 'projectId', 'binding'];
  const actualKeys = Object.keys(value);
  const binding = decodeGeneratedReferenceRequestBinding(value.binding);
  if (!(value.id === undefined || isGeneratedReferenceId(value.id))
    || !isGeneratedReferenceId(value.idempotencyKey)
    || !isGeneratedReferenceId(value.candidateId)
    || !isGeneratedReferenceProjectId(value.projectId)
    || !binding
    || actualKeys.length !== expectedKeys.length
    || actualKeys.some((key) => !expectedKeys.includes(key))) {
    throw new Error('Generation receipt preparation is invalid or contains forbidden fields.');
  }
  return {
    ...(value.id === undefined ? {} : { id: value.id }),
    idempotencyKey: value.idempotencyKey,
    candidateId: value.candidateId,
    projectId: value.projectId,
    binding,
  };
}
