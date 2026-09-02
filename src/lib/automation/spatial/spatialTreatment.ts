/**
 * V2 local spatial treatment authority.  This is deliberately separate from
 * the V1 content-aware cleanup contract: it admits one deterministic,
 * reviewable opaque cover and nothing that can infer coordinates or pixels.
 */
import { isSourceFileContentWitness, type SourceFileContentWitness } from '@/lib/automation/core/sourceFileWitness';
import {
  parseSpatialCleanupMaskDescriptorV1,
  type SpatialCleanupMaskDescriptorV1,
  type SpatialCleanupSourceV1,
  type SpatialCleanupTargetV1,
} from './spatialCleanup';

export interface SpatialTreatmentV2 { kind: 'opaque-cover-v1'; colorSrgb8: '#000000'; alpha: 255; }
export interface SpatialTreatmentOperationV2 {
  kind: 'spatial-treatment-operation'; version: 2; target: SpatialCleanupTargetV1; source: SpatialCleanupSourceV1;
  mask: SpatialCleanupMaskDescriptorV1; treatment: SpatialTreatmentV2; output: 'new-png'; requiresHumanReview: true;
}
export interface SpatialTreatmentApprovalV2 {
  kind: 'spatial-treatment-human-approval'; version: 2; operationFingerprint: string; targetFingerprint: string;
  sourceFingerprint: string; maskFingerprint: string; reviewedResultDigest: string; approvedAt: string;
}
export interface SpatialTreatmentExecutionReceiptV2 {
  kind: 'spatial-treatment-execution-receipt'; version: 2; operationFingerprint: string; targetFingerprint: string;
  sourceFingerprint: string; maskFingerprint: string; revisionBefore: number; revisionAfter: number;
  executionBounds: { left: number; top: number; right: number; bottom: number }; outputDigest: string; executedAt: string;
  runtimeDocumentId?: string; runtimeLayerId?: string;
}
declare const verifiedOperation: unique symbol;
declare const verifiedApproval: unique symbol;
declare const verifiedReceipt: unique symbol;
export type VerifiedSpatialTreatmentOperationV2 = SpatialTreatmentOperationV2 & { readonly [verifiedOperation]: true };
export type VerifiedSpatialTreatmentApprovalV2 = SpatialTreatmentApprovalV2 & { readonly [verifiedApproval]: true };
export type VerifiedSpatialTreatmentExecutionReceiptV2 = SpatialTreatmentExecutionReceiptV2 & { readonly [verifiedReceipt]: true };

type Plain = Record<string, unknown>;
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const fail = (message: string): never => { throw new Error(`Invalid spatial treatment: ${message}`); };
function strictObject(value: unknown, keys: readonly string[], required: readonly string[] = keys): Plain {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('expected plain object');
    const proto = Object.getPrototypeOf(value);
    if ((proto !== Object.prototype && proto !== null) || Object.getOwnPropertySymbols(value).length) fail('object shape');
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const copy = Object.create(null) as Plain;
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (!keys.includes(key) || !('value' in descriptor) || descriptor.get || descriptor.set) fail(`key ${key}`);
      copy[key] = descriptor.value;
    }
    for (const key of required) if (!Object.prototype.hasOwnProperty.call(copy, key)) fail(`missing key ${key}`);
    return copy;
  } catch (error) { if (error instanceof Error && error.message.startsWith('Invalid spatial treatment:')) throw error; return fail('object inspection'); }
}
function text(value: unknown, label: string): string { return typeof value === 'string' ? value : fail(label); }
function digest(value: unknown, label: string): string { const result = text(value, label); return HASH.test(result) ? result : fail(label); }
function integer(value: unknown, label: string, minimum = 0): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) fail(label); const parsed = value as number; return parsed === 0 ? 0 : parsed; }
/** An opaque cover creates exactly one next source revision, never a skipped state. */
function hasExactRevisionTransition(sourceRevision: number, outputRevision: number): boolean { return sourceRevision !== Number.MAX_SAFE_INTEGER && outputRevision === sourceRevision + 1; }
function iso(value: unknown, label: string): string { const result = text(value, label); return !Number.isNaN(Date.parse(result)) && new Date(result).toISOString() === result ? result : fail(label); }
function freeze<T>(value: T): T { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value as Record<string, unknown>)) freeze(child); } return value; }
/** Async functions assimilate an inherited `then`; authority results never inherit one. */
function asyncResult<T extends object>(value: T): T {
  return freeze(Object.assign(Object.create(null) as T, value));
}
function parseTarget(value: unknown): SpatialCleanupTargetV1 {
  const object = strictObject(value, ['projectId', 'documentRefId', 'targetLayer']);
  const projectId = text(object.projectId, 'projectId'), documentRefId = text(object.documentRefId, 'documentRefId');
  if (!ID.test(projectId) || !ID.test(documentRefId) || object.targetLayer !== 'materialized-source-raster-v1') fail('target');
  return freeze({ projectId, documentRefId, targetLayer: 'materialized-source-raster-v1' });
}
function parseSource(value: unknown): SpatialCleanupSourceV1 {
  const object = strictObject(value, ['kind', 'witness', 'tileDocumentId', 'sha256'], ['kind']);
  if (object.kind === 'handle') {
    if (!Object.prototype.hasOwnProperty.call(object, 'witness') || Object.prototype.hasOwnProperty.call(object, 'tileDocumentId') || Object.prototype.hasOwnProperty.call(object, 'sha256')) fail('handle source');
    const raw = strictObject(object.witness, ['kind', 'byteLength', 'lastModified', 'sha256']);
    const candidate = { kind: raw.kind, byteLength: raw.byteLength, lastModified: raw.lastModified, sha256: raw.sha256 };
    if (!isSourceFileContentWitness(candidate)) fail('content witness');
    const witness: SourceFileContentWitness = { kind: 'file-content-v2', byteLength: integer(candidate.byteLength, 'witness.byteLength'), lastModified: integer(candidate.lastModified, 'witness.lastModified'), sha256: digest(candidate.sha256, 'witness.sha256') };
    return freeze({ kind: 'handle', witness: freeze({ ...witness }) });
  }
  if (object.kind === 'snapshot-content-v1') {
    if (Object.prototype.hasOwnProperty.call(object, 'witness') || !Object.prototype.hasOwnProperty.call(object, 'tileDocumentId') || !Object.prototype.hasOwnProperty.call(object, 'sha256')) fail('snapshot source');
    const tileDocumentId = text(object.tileDocumentId, 'tileDocumentId');
    if (!ID.test(tileDocumentId)) fail('tileDocumentId');
    return freeze({ kind: 'snapshot-content-v1', tileDocumentId, sha256: digest(object.sha256, 'snapshot sha256') });
  }
  return fail('source kind');
}
function parseTreatment(value: unknown): SpatialTreatmentV2 {
  const object = strictObject(value, ['kind', 'colorSrgb8', 'alpha']);
  if (object.kind !== 'opaque-cover-v1' || object.colorSrgb8 !== '#000000' || object.alpha !== 255) fail('treatment');
  return freeze({ kind: 'opaque-cover-v1', colorSrgb8: '#000000', alpha: 255 });
}
function parseBounds(value: unknown): SpatialTreatmentExecutionReceiptV2['executionBounds'] {
  const object = strictObject(value, ['left', 'top', 'right', 'bottom']);
  const left = integer(object.left, 'bounds.left'), top = integer(object.top, 'bounds.top'), right = integer(object.right, 'bounds.right'), bottom = integer(object.bottom, 'bounds.bottom');
  if (left >= right || top >= bottom) fail('bounds');
  return freeze({ left, top, right, bottom });
}
export function parseSpatialTreatmentOperationV2(value: unknown): SpatialTreatmentOperationV2 {
  const object = strictObject(value, ['kind', 'version', 'target', 'source', 'mask', 'treatment', 'output', 'requiresHumanReview']);
  if (object.kind !== 'spatial-treatment-operation' || object.version !== 2 || object.output !== 'new-png' || object.requiresHumanReview !== true) fail('operation');
  return freeze({ kind: 'spatial-treatment-operation', version: 2, target: parseTarget(object.target), source: parseSource(object.source), mask: parseSpatialCleanupMaskDescriptorV1(object.mask), treatment: parseTreatment(object.treatment), output: 'new-png', requiresHumanReview: true });
}
export function parseSpatialTreatmentApprovalV2(value: unknown): SpatialTreatmentApprovalV2 {
  const object = strictObject(value, ['kind', 'version', 'operationFingerprint', 'targetFingerprint', 'sourceFingerprint', 'maskFingerprint', 'reviewedResultDigest', 'approvedAt']);
  if (object.kind !== 'spatial-treatment-human-approval' || object.version !== 2) fail('approval');
  return freeze({ kind: 'spatial-treatment-human-approval', version: 2, operationFingerprint: digest(object.operationFingerprint, 'operationFingerprint'), targetFingerprint: digest(object.targetFingerprint, 'targetFingerprint'), sourceFingerprint: digest(object.sourceFingerprint, 'sourceFingerprint'), maskFingerprint: digest(object.maskFingerprint, 'maskFingerprint'), reviewedResultDigest: digest(object.reviewedResultDigest, 'reviewedResultDigest'), approvedAt: iso(object.approvedAt, 'approvedAt') });
}
export function parseSpatialTreatmentExecutionReceiptV2(value: unknown): SpatialTreatmentExecutionReceiptV2 {
  const object = strictObject(value, ['kind', 'version', 'operationFingerprint', 'targetFingerprint', 'sourceFingerprint', 'maskFingerprint', 'revisionBefore', 'revisionAfter', 'executionBounds', 'outputDigest', 'executedAt', 'runtimeDocumentId', 'runtimeLayerId'], ['kind', 'version', 'operationFingerprint', 'targetFingerprint', 'sourceFingerprint', 'maskFingerprint', 'revisionBefore', 'revisionAfter', 'executionBounds', 'outputDigest', 'executedAt']);
  if (object.kind !== 'spatial-treatment-execution-receipt' || object.version !== 2) fail('receipt');
  const revisionBefore = integer(object.revisionBefore, 'revisionBefore'), revisionAfter = integer(object.revisionAfter, 'revisionAfter');
  if (!hasExactRevisionTransition(revisionBefore, revisionAfter)) fail('revisions');
  const runtimeDocumentId = Object.prototype.hasOwnProperty.call(object, 'runtimeDocumentId') ? text(object.runtimeDocumentId, 'runtimeDocumentId') : undefined;
  const runtimeLayerId = Object.prototype.hasOwnProperty.call(object, 'runtimeLayerId') ? text(object.runtimeLayerId, 'runtimeLayerId') : undefined;
  if ((runtimeDocumentId !== undefined && !ID.test(runtimeDocumentId)) || (runtimeLayerId !== undefined && !ID.test(runtimeLayerId))) fail('runtime evidence');
  return freeze({ kind: 'spatial-treatment-execution-receipt', version: 2, operationFingerprint: digest(object.operationFingerprint, 'operationFingerprint'), targetFingerprint: digest(object.targetFingerprint, 'targetFingerprint'), sourceFingerprint: digest(object.sourceFingerprint, 'sourceFingerprint'), maskFingerprint: digest(object.maskFingerprint, 'maskFingerprint'), revisionBefore, revisionAfter, executionBounds: parseBounds(object.executionBounds), outputDigest: digest(object.outputDigest, 'outputDigest'), executedAt: iso(object.executedAt, 'executedAt'), ...(runtimeDocumentId ? { runtimeDocumentId } : {}), ...(runtimeLayerId ? { runtimeLayerId } : {}) });
}
function stableJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : fail('nonfinite canonical value');
  if (Array.isArray(value)) fail('arrays are not part of this contract');
  if (value && typeof value === 'object') { const object = strictObject(value, Object.keys(value)); return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(',')}}`; }
  return fail('canonical value');
}
async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('WebCrypto SHA-256 is unavailable');
  const result = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
  return Array.from(result, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
/**
 * The byte prefix (rather than a JSON wrapper) means V1's generic JSON hash
 * cannot reproduce this digest by accepting a caller-supplied lookalike value.
 */
async function sha256(value: unknown): Promise<string> { return sha256Bytes(new TextEncoder().encode(`gimpshop-spatial-treatment-v2\u0000${stableJson(value)}`)); }
/** All V2 fingerprints are cryptographically domain-separated from V1. */
export const fingerprintSpatialTreatmentV2 = async (value: unknown): Promise<string> => sha256(value);
export const fingerprintSpatialTreatmentOperationV2 = async (value: unknown): Promise<string> => sha256(parseSpatialTreatmentOperationV2(value));
export async function createSpatialTreatmentApprovalV2(value: { operation: unknown; reviewedResultDigest: string; approvedAt: string }): Promise<SpatialTreatmentApprovalV2> {
  const input = strictObject(value, ['operation', 'reviewedResultDigest', 'approvedAt']);
  const operation = parseSpatialTreatmentOperationV2(input.operation), reviewedResultDigest = digest(input.reviewedResultDigest, 'reviewedResultDigest'), approvedAt = iso(input.approvedAt, 'approvedAt');
  // Do not await an Array here: a polluted inherited `then` can assimilate it.
  const operationFingerprint = await sha256(operation), targetFingerprint = await sha256(operation.target), sourceFingerprint = await sha256(operation.source), maskFingerprint = await sha256(operation.mask);
  return asyncResult({ kind: 'spatial-treatment-human-approval', version: 2, operationFingerprint, targetFingerprint, sourceFingerprint, maskFingerprint, reviewedResultDigest, approvedAt });
}
export async function createSpatialTreatmentExecutionReceiptV2(value: { operation: unknown; approval: unknown; revisionBefore: number; revisionAfter: number; outputDigest: string; executedAt: string; runtimeDocumentId?: string; runtimeLayerId?: string }): Promise<SpatialTreatmentExecutionReceiptV2> {
  const input = strictObject(value, ['operation', 'approval', 'revisionBefore', 'revisionAfter', 'outputDigest', 'executedAt', 'runtimeDocumentId', 'runtimeLayerId'], ['operation', 'approval', 'revisionBefore', 'revisionAfter', 'outputDigest', 'executedAt']);
  const operation = parseSpatialTreatmentOperationV2(input.operation), approval = parseSpatialTreatmentApprovalV2(input.approval);
  const revisionBefore = integer(input.revisionBefore, 'revisionBefore'), revisionAfter = integer(input.revisionAfter, 'revisionAfter'); if (!hasExactRevisionTransition(revisionBefore, revisionAfter)) fail('revisions');
  const outputDigest = digest(input.outputDigest, 'outputDigest'), executedAt = iso(input.executedAt, 'executedAt');
  const runtimeDocumentId = Object.prototype.hasOwnProperty.call(input, 'runtimeDocumentId') ? text(input.runtimeDocumentId, 'runtimeDocumentId') : undefined;
  const runtimeLayerId = Object.prototype.hasOwnProperty.call(input, 'runtimeLayerId') ? text(input.runtimeLayerId, 'runtimeLayerId') : undefined;
  if ((runtimeDocumentId !== undefined && !ID.test(runtimeDocumentId)) || (runtimeLayerId !== undefined && !ID.test(runtimeLayerId))) fail('runtime evidence');
  const operationFingerprint = await sha256(operation), targetFingerprint = await sha256(operation.target), sourceFingerprint = await sha256(operation.source), maskFingerprint = await sha256(operation.mask);
  if (approval.operationFingerprint !== operationFingerprint || approval.targetFingerprint !== targetFingerprint || approval.sourceFingerprint !== sourceFingerprint || approval.maskFingerprint !== maskFingerprint || approval.reviewedResultDigest !== outputDigest) fail('receipt binding');
  return asyncResult({ kind: 'spatial-treatment-execution-receipt', version: 2, operationFingerprint, targetFingerprint, sourceFingerprint, maskFingerprint, revisionBefore, revisionAfter, executionBounds: { ...operation.mask.bounds }, outputDigest, executedAt, ...(runtimeDocumentId ? { runtimeDocumentId } : {}), ...(runtimeLayerId ? { runtimeLayerId } : {}) });
}
export async function verifySpatialTreatmentOperationV2(value: unknown): Promise<VerifiedSpatialTreatmentOperationV2> { return asyncResult(parseSpatialTreatmentOperationV2(value)) as VerifiedSpatialTreatmentOperationV2; }
export async function verifySpatialTreatmentApprovalV2(value: unknown, operationValue: unknown): Promise<VerifiedSpatialTreatmentApprovalV2> {
  const approval = parseSpatialTreatmentApprovalV2(value), operation = parseSpatialTreatmentOperationV2(operationValue);
  const operationFingerprint = await sha256(operation), targetFingerprint = await sha256(operation.target), sourceFingerprint = await sha256(operation.source), maskFingerprint = await sha256(operation.mask);
  if (approval.operationFingerprint !== operationFingerprint || approval.targetFingerprint !== targetFingerprint || approval.sourceFingerprint !== sourceFingerprint || approval.maskFingerprint !== maskFingerprint) fail('approval binding');
  return asyncResult(approval) as VerifiedSpatialTreatmentApprovalV2;
}
export async function verifySpatialTreatmentExecutionReceiptV2(value: unknown, operationValue: unknown, approvalValue: unknown): Promise<VerifiedSpatialTreatmentExecutionReceiptV2> {
  const receipt = parseSpatialTreatmentExecutionReceiptV2(value), operation = parseSpatialTreatmentOperationV2(operationValue), approval = parseSpatialTreatmentApprovalV2(approvalValue);
  const verifiedApproval = await verifySpatialTreatmentApprovalV2(approval, operation);
  const operationFingerprint = await sha256(operation), targetFingerprint = await sha256(operation.target), sourceFingerprint = await sha256(operation.source), maskFingerprint = await sha256(operation.mask);
  const bounds = operation.mask.bounds;
  if (!hasExactRevisionTransition(receipt.revisionBefore, receipt.revisionAfter)) fail('revisions');
  if (receipt.operationFingerprint !== operationFingerprint || receipt.targetFingerprint !== targetFingerprint || receipt.sourceFingerprint !== sourceFingerprint || receipt.maskFingerprint !== maskFingerprint || receipt.executionBounds.left !== bounds.left || receipt.executionBounds.top !== bounds.top || receipt.executionBounds.right !== bounds.right || receipt.executionBounds.bottom !== bounds.bottom || receipt.outputDigest !== verifiedApproval.reviewedResultDigest) fail('receipt binding');
  return asyncResult(receipt) as VerifiedSpatialTreatmentExecutionReceiptV2;
}
