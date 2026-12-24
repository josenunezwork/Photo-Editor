import type { Document } from '@/model/Document';
import { exportExtension } from '@/lib/export/exportFormats';
import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson, readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/index';

/**
 * A browser download is an external effect: it cannot be rolled back or safely
 * retried after the browser has been asked to begin it.  This module keeps the
 * reviewed description public and the actual consent process-local.
 */
export const AGENT_EXPORT_GRANT_V1 = 'agent-export-grant-v1' as const;
const HASH = /^[a-f0-9]{64}$/;
/**
 * The closed export vocabularies. Element order is part of the contract: the
 * request parser's `includes` checks and the declared provider schema both
 * read these arrays, so `agentExportRequest.ts` imports them rather than
 * restating them.
 */
export const AGENT_EXPORT_FORMATS_V1 = ['png', 'jpeg', 'webp', 'avif', 'tiff'] as const;
export const AGENT_EXPORT_BACKGROUNDS_V1 = ['transparent', 'white', 'black'] as const;
export const AGENT_EXPORT_SCOPES_V1 = ['document', 'active-layer', 'selection'] as const;
const FORMATS = AGENT_EXPORT_FORMATS_V1;
const BACKGROUNDS = AGENT_EXPORT_BACKGROUNDS_V1;
const SCOPES = AGENT_EXPORT_SCOPES_V1;
const DESCRIPTOR_KEYS = ['version', 'grantDigest', 'runId', 'documentId', 'revision', 'generation', 'allowedFormats', 'filenamePrefix', 'filenamePattern', 'maxCount', 'scaleMin', 'scaleMax', 'qualityMin', 'qualityMax', 'allowedBackgrounds', 'allowedScopes', 'maxPixels', 'maxEncodedBytes'] as const;

export type AgentExportFormatV1 = typeof FORMATS[number];
export type AgentExportBackgroundV1 = typeof BACKGROUNDS[number];
export type AgentExportScopeV1 = typeof SCOPES[number];

/** Public, portable correlation data. Parsing it never creates consent. */
export interface AgentExportGrantDescriptorV1 {
  readonly version: typeof AGENT_EXPORT_GRANT_V1;
  readonly grantDigest: string;
  readonly runId: string;
  readonly documentId: string;
  readonly revision: number;
  readonly generation: number;
  readonly allowedFormats: readonly AgentExportFormatV1[];
  /** A plain filename stem, never a path or a browser destination. */
  readonly filenamePrefix: string;
  /** Literal filename template containing exactly one `{index}` and `{format}`. */
  readonly filenamePattern: string;
  readonly maxCount: number;
  readonly scaleMin: number;
  readonly scaleMax: number;
  readonly qualityMin: number;
  readonly qualityMax: number;
  readonly allowedBackgrounds: readonly AgentExportBackgroundV1[];
  readonly allowedScopes: readonly AgentExportScopeV1[];
  readonly maxPixels: number;
  readonly maxEncodedBytes: number;
}

export interface AgentExportFileRequestV1 {
  readonly filename: string;
  readonly format: AgentExportFormatV1;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly quality: number;
  readonly background: AgentExportBackgroundV1;
  readonly scope: AgentExportScopeV1;
  /** The actual encoded byte count, if already known; otherwise an upper bound. */
  readonly encodedBytes: number;
}

export interface AgentExportConsumeContextV1 {
  readonly runId: string;
  readonly document: Document;
  readonly revision: number;
  readonly generation: number;
  readonly files: readonly AgentExportFileRequestV1[];
}

export type AgentExportConsumeResultV1 =
  | Readonly<{ ok: true; reservation: object; remainingCount: number }>
  | Readonly<{ ok: false; reason: 'needs-human-export-consent' | 'stale-document' | 'invalid-request' | 'grant-exhausted' }>;

export type AgentExportReceiptStatusV1 = 'requested' | 'encoded' | 'download-requested' | 'uncertain';
export interface AgentExportReceiptV1 {
  readonly kind: 'agent-export-receipt';
  readonly version: 1;
  readonly runId: string;
  readonly status: AgentExportReceiptStatusV1;
  readonly exports: readonly AgentExportReceiptEntryV1[];
  readonly retry: 'never-automatic-after-browser-io';
}
export type AgentExportReceiptEntryV1 = Readonly<{ filename: string; format: AgentExportFormatV1; width: number; height: number } & Partial<{ encodedBytes: number; digest: string }>>;

interface GrantSecret { readonly descriptor: AgentExportGrantDescriptorV1; readonly document: Document; remaining: number; readonly consumedIndices: Set<number>; revoked: boolean; }
interface ReviewSecret { readonly descriptor: AgentExportGrantDescriptorV1; readonly document: Document; }
interface ReservationSecret { readonly descriptor: AgentExportGrantDescriptorV1; readonly files: readonly AgentExportFileRequestV1[]; finalized: boolean; }
const reviewTokens = new WeakMap<object, ReviewSecret>();
const grants = new WeakMap<object, GrantSecret>();
const reservations = new WeakMap<object, ReservationSecret>();

function ownArray<T extends string>(value: unknown, permitted: readonly T[], maximum: number): readonly T[] | null {
  const array = readDenseDataArray(value, maximum); if (!array || array.length < 1) return null;
  const seen = new Set<T>(); const result: T[] = [];
  for (const item of array) { if (typeof item !== 'string' || !permitted.includes(item as T) || seen.has(item as T)) return null; seen.add(item as T); result.push(item as T); }
  return Object.freeze(result);
}
function integer(value: unknown, min: number, max: number): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max; }
function finite(value: unknown, min: number, max: number): value is number { return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max; }
function safeString(value: unknown, max: number): value is string { return typeof value === 'string' && value.length > 0 && value.length <= max && !/[\\/\u0000-\u001f\u007f]/.test(value) && !value.includes('..') && value === value.normalize('NFC'); }
function isObject(value: unknown): value is object { return value !== null && (typeof value === 'object' || typeof value === 'function'); }
function isFormat(value: unknown): value is AgentExportFormatV1 { return typeof value === 'string' && FORMATS.includes(value as AgentExportFormatV1); }
function isBackground(value: unknown): value is AgentExportBackgroundV1 { return typeof value === 'string' && BACKGROUNDS.includes(value as AgentExportBackgroundV1); }
function isScope(value: unknown): value is AgentExportScopeV1 { return typeof value === 'string' && SCOPES.includes(value as AgentExportScopeV1); }
function expectedFilename(descriptor: AgentExportGrantDescriptorV1, index: number, format: AgentExportFormatV1): string { return descriptor.filenamePattern.replace('{index}', String(index)).replace('{format}', exportExtension(format)); }
function descriptorEqual(left: AgentExportGrantDescriptorV1, right: AgentExportGrantDescriptorV1): boolean { return left.grantDigest === right.grantDigest && left.runId === right.runId && left.documentId === right.documentId && left.revision === right.revision && left.generation === right.generation && left.filenamePrefix === right.filenamePrefix && left.filenamePattern === right.filenamePattern && left.maxCount === right.maxCount && left.scaleMin === right.scaleMin && left.scaleMax === right.scaleMax && left.qualityMin === right.qualityMin && left.qualityMax === right.qualityMax && left.maxPixels === right.maxPixels && left.maxEncodedBytes === right.maxEncodedBytes && left.allowedFormats.join(',') === right.allowedFormats.join(',') && left.allowedBackgrounds.join(',') === right.allowedBackgrounds.join(',') && left.allowedScopes.join(',') === right.allowedScopes.join(','); }

export function parseAgentExportGrantDescriptorV1(value: unknown): AgentExportGrantDescriptorV1 | null {
  const raw = readExactDataRecord(value, { required: DESCRIPTOR_KEYS }); if (!raw || raw.version !== AGENT_EXPORT_GRANT_V1 || !HASH.test(String(raw.grantDigest)) || !safeString(raw.runId, 128) || !safeString(raw.documentId, 256) || !integer(raw.revision, 0, Number.MAX_SAFE_INTEGER) || !integer(raw.generation, 0, Number.MAX_SAFE_INTEGER) || !safeString(raw.filenamePrefix, 80) || !safeString(raw.filenamePattern, 160) || !integer(raw.maxCount, 1, 8) || !finite(raw.scaleMin, 0.01, 8) || !finite(raw.scaleMax, 0.01, 8) || raw.scaleMin > raw.scaleMax || !finite(raw.qualityMin, 0, 1) || !finite(raw.qualityMax, 0, 1) || raw.qualityMin > raw.qualityMax || !integer(raw.maxPixels, 1, 268_435_456) || !integer(raw.maxEncodedBytes, 1, 1_073_741_824)) return null;
  const allowedFormats = ownArray(raw.allowedFormats, FORMATS, FORMATS.length); const allowedBackgrounds = ownArray(raw.allowedBackgrounds, BACKGROUNDS, BACKGROUNDS.length); const allowedScopes = ownArray(raw.allowedScopes, SCOPES, SCOPES.length);
  if (!allowedFormats || !allowedBackgrounds || !allowedScopes || !raw.filenamePattern.startsWith(raw.filenamePrefix) || (raw.filenamePattern.match(/\{index\}/g)?.length ?? 0) !== 1 || (raw.filenamePattern.match(/\{format\}/g)?.length ?? 0) !== 1 || /\{(?!index\}|format\})/.test(raw.filenamePattern)) return null;
  return Object.freeze({ version: AGENT_EXPORT_GRANT_V1, grantDigest: raw.grantDigest as string, runId: raw.runId as string, documentId: raw.documentId as string, revision: raw.revision as number, generation: raw.generation as number, allowedFormats, filenamePrefix: raw.filenamePrefix as string, filenamePattern: raw.filenamePattern as string, maxCount: raw.maxCount as number, scaleMin: raw.scaleMin as number, scaleMax: raw.scaleMax as number, qualityMin: raw.qualityMin as number, qualityMax: raw.qualityMax as number, allowedBackgrounds, allowedScopes, maxPixels: raw.maxPixels as number, maxEncodedBytes: raw.maxEncodedBytes as number });
}

/** Domain-separated public fingerprint. It does not confer a grant. */
export async function digestAgentExportGrantDescriptorV1(value: AgentExportGrantDescriptorV1): Promise<string> {
  const { grantDigest: _ignored, ...descriptor } = value;
  return digestCanonicalJson({ domain: 'gimpshop-web:agent-export-grant:v1', descriptor }, AUTOMATION_CORE_BUDGETS.agentRunProtocol);
}

/** Call only after the reviewed export grant has been accepted by a human. */
export async function mintAgentExportReviewTokenV1(input: { descriptor: unknown; document: Document }): Promise<object | null> {
  const descriptor = parseAgentExportGrantDescriptorV1(input.descriptor);
  if (!descriptor || !isObject(input.document) || input.document.id !== descriptor.documentId || input.document.revision !== descriptor.revision) return null;
  try { if (await digestAgentExportGrantDescriptorV1(descriptor) !== descriptor.grantDigest) return null; } catch { return null; }
  const token = {}; reviewTokens.set(token, { descriptor, document: input.document }); return token;
}

/** A review token is consumed even by an invalid mint attempt, preventing replay. */
export function mintAgentExportGrantV1(input: { trustedHumanReviewToken: object; descriptor: unknown; document: Document }): object | null {
  if (!isObject(input.trustedHumanReviewToken)) return null;
  const review = reviewTokens.get(input.trustedHumanReviewToken); if (!review) return null; reviewTokens.delete(input.trustedHumanReviewToken);
  const descriptor = parseAgentExportGrantDescriptorV1(input.descriptor);
  if (!descriptor || !isObject(input.document) || review.document !== input.document || !descriptorEqual(review.descriptor, descriptor)) return null;
  const grant = {}; grants.set(grant, { descriptor, document: input.document, remaining: descriptor.maxCount, consumedIndices: new Set(), revoked: false }); return grant;
}

function validFile(descriptor: AgentExportGrantDescriptorV1, file: unknown, index: number, usedIndices: ReadonlySet<number>): file is AgentExportFileRequestV1 {
  const raw = readExactDataRecord(file, { required: ['filename', 'format', 'width', 'height', 'scale', 'quality', 'background', 'scope', 'encodedBytes'] });
  if (!raw || !safeString(raw.filename, 192) || !isFormat(raw.format) || !integer(raw.width, 1, 65_536) || !integer(raw.height, 1, 65_536) || !finite(raw.scale, descriptor.scaleMin, descriptor.scaleMax) || !finite(raw.quality, descriptor.qualityMin, descriptor.qualityMax) || !isBackground(raw.background) || !isScope(raw.scope) || !integer(raw.encodedBytes, 0, descriptor.maxEncodedBytes)) return false;
  return descriptor.allowedFormats.includes(raw.format) && descriptor.allowedBackgrounds.includes(raw.background) && descriptor.allowedScopes.includes(raw.scope) && raw.width * raw.height <= descriptor.maxPixels && raw.filename === expectedFilename(descriptor, index, raw.format) && !usedIndices.has(index);
}

/**
 * Reserves all requested downloads before browser I/O.  A failed encode or an
 * interrupted download remains a terminal, uncertain external effect; callers
 * must ask the person before attempting another export.
 */
export function consumeAgentExportGrantV1(grant: object | null | undefined, context: AgentExportConsumeContextV1): AgentExportConsumeResultV1 {
  if (!isObject(grant)) return { ok: false, reason: 'needs-human-export-consent' };
  const secret = grants.get(grant); if (!secret || secret.revoked) return { ok: false, reason: 'needs-human-export-consent' };
  const files = readDenseDataArray(context?.files, 8); if (!files || files.length < 1) return { ok: false, reason: 'invalid-request' };
  if (secret.document !== context.document || context.document.id !== secret.descriptor.documentId || context.runId !== secret.descriptor.runId || context.revision !== secret.descriptor.revision || context.generation !== secret.descriptor.generation || context.document.revision !== secret.descriptor.revision) { secret.revoked = true; return { ok: false, reason: 'stale-document' }; }
  if (files.length > secret.remaining) return { ok: false, reason: 'grant-exhausted' };
  const start = secret.descriptor.maxCount - secret.remaining + 1;
  let totalEncodedBytes = 0;
  for (let offset = 0; offset < files.length; offset += 1) {
    if (!validFile(secret.descriptor, files[offset], start + offset, secret.consumedIndices)) return { ok: false, reason: 'invalid-request' };
    const encodedBytes = (files[offset] as AgentExportFileRequestV1).encodedBytes;
    if (totalEncodedBytes > secret.descriptor.maxEncodedBytes - encodedBytes) return { ok: false, reason: 'invalid-request' };
    totalEncodedBytes += encodedBytes;
  }
  // Deliberately decrement before encode/download. No exception path restores it.
  secret.remaining -= files.length; for (let offset = 0; offset < files.length; offset += 1) secret.consumedIndices.add(start + offset);
  const reservation = {}; reservations.set(reservation, { descriptor: secret.descriptor, files: Object.freeze(files.map((file) => Object.freeze({ ...(file as AgentExportFileRequestV1) }))), finalized: false });
  return { ok: true, reservation, remainingCount: secret.remaining };
}

/** Projects a receipt without pixels, browser paths, provider output, or credentials. */
export function createAgentExportReceiptV1(reservation: object | null | undefined, status: AgentExportReceiptStatusV1, encoded: readonly Readonly<{ digest: string; encodedBytes: number }>[] = []): AgentExportReceiptV1 | null {
  if (!isObject(reservation)) return null; const secret = reservations.get(reservation); if (!secret || secret.finalized || !['requested', 'encoded', 'download-requested', 'uncertain'].includes(status)) return null;
  const encodedValues = readDenseDataArray(encoded, 8); if (!encodedValues) return null;
  let exports: AgentExportReceiptEntryV1[];
  if (status === 'requested') {
    if (encodedValues.length !== 0) return null;
    exports = secret.files.map((file) => Object.freeze({ filename: file.filename, format: file.format, width: file.width, height: file.height }));
  } else {
    if (encodedValues.length !== secret.files.length) return null;
    let totalEncodedBytes = 0;
    exports = [];
    for (let index = 0; index < encodedValues.length; index += 1) {
      const raw = readExactDataRecord(encodedValues[index], { required: ['digest', 'encodedBytes'] }); const file = secret.files[index]!;
      if (!raw || !HASH.test(String(raw.digest)) || !integer(raw.encodedBytes, 0, file.encodedBytes) || totalEncodedBytes > secret.descriptor.maxEncodedBytes - (raw.encodedBytes as number)) return null;
      totalEncodedBytes += raw.encodedBytes as number;
      exports.push(Object.freeze({ filename: file.filename, format: file.format, width: file.width, height: file.height, encodedBytes: raw.encodedBytes as number, digest: raw.digest as string }));
    }
  }
  // Finalize only after every caller-supplied receipt value has been validated.
  secret.finalized = true;
  return Object.freeze({ kind: 'agent-export-receipt', version: 1, runId: secret.descriptor.runId, status, exports: Object.freeze(exports), retry: 'never-automatic-after-browser-io' });
}
