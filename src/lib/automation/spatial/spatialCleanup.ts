/**
 * Local-only, human-reviewed authority for one destructive spatial cleanup.
 * This contract intentionally does not schedule work or invoke an image engine.
 */
import { isSourceFileContentWitness, type SourceFileContentWitness } from '../core/sourceFileWitness';
import { sha256SpatialMask } from './spatialMaskStore';
import { AUTOMATION_CORE_BUDGETS, canonicalStableJson, sha256Text } from '../core/index';

export const SPATIAL_CLEANUP_MAX_DIMENSION = 8_192;
export const SPATIAL_CLEANUP_MAX_PIXELS = 16 * 1024 * 1024;
export const SPATIAL_CLEANUP_MAX_COVERAGE = 0.5;

/**
 * “V1” identifies the stable wire/schema version, not an Object.prototype
 * instance contract. Async authority APIs return frozen null-prototype records
 * to prevent inherited thenable resolution. Consumers must use Object.hasOwn,
 * field reads, spreads, or serialization—not instance methods or instanceof.
 */
export interface SpatialCleanupBoundsV1 { left: number; top: number; right: number; bottom: number; }
/** The fixed semantic layer survives reopen; runtime layer IDs must not authorize mutation. */
export interface SpatialCleanupTargetV1 { projectId: string; documentRefId: string; targetLayer: 'materialized-source-raster-v1'; }
export type SpatialCleanupSourceV1 =
  | { kind: 'handle'; witness: SourceFileContentWitness }
  | { kind: 'snapshot-content-v1'; tileDocumentId: string; sha256: string };
export interface SpatialCleanupMaskDescriptorV1 {
  kind: 'alpha8-row-major-v1'; width: number; height: number; byteLength: number; sha256: string;
  bounds: SpatialCleanupBoundsV1; selectedPixelCount: number; coverage: number;
}
export interface SpatialCleanupOperationV1 {
  kind: 'spatial-cleanup-operation'; version: 1; target: SpatialCleanupTargetV1; source: SpatialCleanupSourceV1;
  mask: SpatialCleanupMaskDescriptorV1; action: 'content-aware-fill'; output: 'new-png'; requiresHumanReview: true;
}
export interface SpatialCleanupApprovalV1 {
  kind: 'spatial-cleanup-human-approval'; version: 1; operationFingerprint: string; targetFingerprint: string;
  sourceFingerprint: string; maskFingerprint: string; reviewedResultDigest: string; approvedAt: string;
}
export interface SpatialCleanupExecutionReceiptV1 {
  kind: 'spatial-cleanup-execution-receipt'; version: 1; operationFingerprint: string; targetFingerprint: string;
  sourceFingerprint: string; maskFingerprint: string; revisionBefore: number; revisionAfter: number;
  executionBounds: SpatialCleanupBoundsV1; outputDigest: string; executedAt: string;
  runtimeDocumentId?: string; runtimeLayerId?: string;
}

declare const verifiedOperation: unique symbol;
declare const verifiedApproval: unique symbol;
declare const verifiedReceipt: unique symbol;
export type VerifiedSpatialCleanupOperationV1 = SpatialCleanupOperationV1 & { readonly [verifiedOperation]: true };
export type VerifiedSpatialCleanupApprovalV1 = SpatialCleanupApprovalV1 & { readonly [verifiedApproval]: true };
export type VerifiedSpatialCleanupExecutionReceiptV1 = SpatialCleanupExecutionReceiptV1 & { readonly [verifiedReceipt]: true };

type Plain = Record<string, unknown>;
const hash = /^[a-f0-9]{64}$/;
const id = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const fail = (message: string): never => { throw new Error(`Invalid spatial cleanup: ${message}`); };

function strictObject(value: unknown, keys: readonly string[], required: readonly string[] = keys): Plain {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('expected plain object');
    const proto = Object.getPrototypeOf(value);
    if ((proto !== Object.prototype && proto !== null) || Object.getOwnPropertySymbols(value).length) fail('object shape');
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const snapshot = Object.create(null) as Plain;
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (!keys.includes(key) || !('value' in descriptor) || descriptor.get || descriptor.set) fail(`key ${key}`);
      snapshot[key] = descriptor.value;
    }
    for (const key of required) if (!Object.prototype.hasOwnProperty.call(snapshot, key)) fail(`missing key ${key}`);
    return snapshot;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Invalid spatial cleanup:')) throw error;
    return fail('object inspection');
  }
}
function text(value: unknown, label: string): string { return typeof value === 'string' ? value : fail(label); }
function digest(value: unknown, label: string): string { const result = text(value, label); return hash.test(result) ? result : fail(label); }
function integer(value: unknown, label: string, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) fail(label);
  // Canonical JSON has no negative zero; retain that invariant in frozen values too.
  const parsed = value as number;
  return parsed === 0 ? 0 : parsed;
}
/** A receipt represents exactly one committed document revision, never a range. */
function exactRevision(before: number, after: number): boolean {
  return before !== Number.MAX_SAFE_INTEGER && after === before + 1;
}
function iso(value: unknown, label: string): string {
  const result = text(value, label);
  return !Number.isNaN(Date.parse(result)) && new Date(result).toISOString() === result ? result : fail(label);
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) freeze(child);
  }
  return value;
}
/**
 * Async functions resolve their result through the Promise resolution
 * procedure. Keep V1 authority results off Object.prototype so an inherited
 * configurable `then` cannot replace a validated result during that step.
 *
 * This deliberately changes only the top-level result container: nested
 * contract values retain their existing canonical shape and serialization.
 */
function asyncAuthorityResult<T extends object>(value: T): T {
  const result = Object.assign(Object.create(null) as object, value) as T;
  return freeze(result);
}
function parseTarget(value: unknown): SpatialCleanupTargetV1 {
  const object = strictObject(value, ['projectId', 'documentRefId', 'targetLayer']);
  const projectId = text(object.projectId, 'projectId'), documentRefId = text(object.documentRefId, 'documentRefId');
  if (!id.test(projectId) || !id.test(documentRefId) || object.targetLayer !== 'materialized-source-raster-v1') fail('target');
  return freeze({ projectId, documentRefId, targetLayer: 'materialized-source-raster-v1' });
}
function parseSource(value: unknown): SpatialCleanupSourceV1 {
  const object = strictObject(value, ['kind', 'witness', 'tileDocumentId', 'sha256'], ['kind']);
  if (object.kind === 'handle') {
    if (!Object.prototype.hasOwnProperty.call(object, 'witness') || Object.prototype.hasOwnProperty.call(object, 'tileDocumentId') || Object.prototype.hasOwnProperty.call(object, 'sha256')) fail('handle source');
    const raw = strictObject(object.witness, ['kind', 'byteLength', 'lastModified', 'sha256']);
    const witnessCandidate = { kind: raw.kind, byteLength: raw.byteLength, lastModified: raw.lastModified, sha256: raw.sha256 };
    if (!isSourceFileContentWitness(witnessCandidate)) fail('content witness');
    const witness: SourceFileContentWitness = {
      kind: 'file-content-v2', byteLength: integer(witnessCandidate.byteLength, 'witness.byteLength'),
      lastModified: integer(witnessCandidate.lastModified, 'witness.lastModified'), sha256: digest(witnessCandidate.sha256, 'witness.sha256'),
    };
    return freeze({ kind: 'handle', witness: freeze({ ...witness }) });
  }
  if (object.kind === 'snapshot-content-v1') {
    if (Object.prototype.hasOwnProperty.call(object, 'witness') || !Object.prototype.hasOwnProperty.call(object, 'tileDocumentId') || !Object.prototype.hasOwnProperty.call(object, 'sha256')) fail('snapshot source');
    const tileDocumentId = text(object.tileDocumentId, 'tileDocumentId');
    if (!id.test(tileDocumentId)) fail('tileDocumentId');
    return freeze({ kind: 'snapshot-content-v1', tileDocumentId, sha256: digest(object.sha256, 'snapshot sha256') });
  }
  return fail('source kind');
}
function parseBounds(value: unknown, width: number, height: number): SpatialCleanupBoundsV1 {
  const object = strictObject(value, ['left', 'top', 'right', 'bottom']);
  const left = integer(object.left, 'bounds.left'), top = integer(object.top, 'bounds.top');
  const right = integer(object.right, 'bounds.right'), bottom = integer(object.bottom, 'bounds.bottom');
  if (left >= right || top >= bottom || right > width || bottom > height) fail('bounds');
  return freeze({ left, top, right, bottom });
}
export function parseSpatialCleanupMaskDescriptorV1(value: unknown): SpatialCleanupMaskDescriptorV1 {
  const object = strictObject(value, ['kind', 'width', 'height', 'byteLength', 'sha256', 'bounds', 'selectedPixelCount', 'coverage']);
  if (object.kind !== 'alpha8-row-major-v1') fail('mask encoding');
  const width = integer(object.width, 'width', 1), height = integer(object.height, 'height', 1);
  if (width > SPATIAL_CLEANUP_MAX_DIMENSION || height > SPATIAL_CLEANUP_MAX_DIMENSION || width * height > SPATIAL_CLEANUP_MAX_PIXELS) fail('mask dimensions');
  const byteLength = integer(object.byteLength, 'byteLength');
  if (byteLength !== width * height) fail('mask byteLength');
  const selectedPixelCount = integer(object.selectedPixelCount, 'selectedPixelCount', 1);
  if (selectedPixelCount >= byteLength) fail('mask full frame');
  const coverage = typeof object.coverage === 'number' ? object.coverage : fail('mask coverage');
  if (!Number.isFinite(coverage) || coverage <= 0 || coverage > SPATIAL_CLEANUP_MAX_COVERAGE || coverage !== selectedPixelCount / byteLength) fail('mask coverage');
  return freeze({ kind: 'alpha8-row-major-v1', width, height, byteLength, sha256: digest(object.sha256, 'mask sha256'), bounds: parseBounds(object.bounds, width, height), selectedPixelCount, coverage });
}

/** Builds the only accepted descriptor form from the complete alpha8, row-major mask bytes. */
export async function createSpatialCleanupMaskDescriptorV1(bytes: Uint8Array, width: number, height: number): Promise<SpatialCleanupMaskDescriptorV1> {
  integer(width, 'width', 1); integer(height, 'height', 1);
  if (width > SPATIAL_CLEANUP_MAX_DIMENSION || height > SPATIAL_CLEANUP_MAX_DIMENSION || width * height > SPATIAL_CLEANUP_MAX_PIXELS || bytes.length !== width * height) fail('mask bytes');
  const snapshot = new Uint8Array(bytes); // no caller-owned bytes survive the await below
  let selected = 0, left = width, top = height, right = 0, bottom = 0;
  // Must match the canvas fill hole predicate exactly: alpha8 values > 127 select a pixel.
  for (let index = 0; index < snapshot.length; index += 1) if (snapshot[index]! > 127) {
    selected += 1; const x = index % width, y = Math.floor(index / width);
    left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
  }
  if (!selected) fail('mask coverage');
  if (selected === snapshot.length) fail('mask full frame');
  if (selected / snapshot.length > SPATIAL_CLEANUP_MAX_COVERAGE) fail('mask coverage');
  // The store builds its canonical preimage synchronously before yielding.
  const result = await sha256SpatialMask(width, height, snapshot);
  return parseSpatialCleanupMaskDescriptorV1({ kind: 'alpha8-row-major-v1', width, height, byteLength: snapshot.length, sha256: result, bounds: { left, top, right, bottom }, selectedPixelCount: selected, coverage: selected / snapshot.length });
}
/** Recomputes every canonical mask field from a byte snapshot before any crypto await. */
export async function verifySpatialCleanupMaskBytesV1(bytes: Uint8Array, descriptorValue: unknown): Promise<SpatialCleanupMaskDescriptorV1> {
  const descriptor = parseSpatialCleanupMaskDescriptorV1(descriptorValue);
  const snapshot = new Uint8Array(bytes);
  const derived = await createSpatialCleanupMaskDescriptorV1(snapshot, descriptor.width, descriptor.height);
  if (derived.byteLength !== descriptor.byteLength || derived.sha256 !== descriptor.sha256 || derived.selectedPixelCount !== descriptor.selectedPixelCount || derived.coverage !== descriptor.coverage || derived.bounds.left !== descriptor.bounds.left || derived.bounds.top !== descriptor.bounds.top || derived.bounds.right !== descriptor.bounds.right || derived.bounds.bottom !== descriptor.bounds.bottom) fail('mask bytes binding');
  return descriptor;
}
export function parseSpatialCleanupOperationV1(value: unknown): SpatialCleanupOperationV1 {
  const object = strictObject(value, ['kind', 'version', 'target', 'source', 'mask', 'action', 'output', 'requiresHumanReview']);
  if (object.kind !== 'spatial-cleanup-operation' || object.version !== 1 || object.action !== 'content-aware-fill' || object.output !== 'new-png' || object.requiresHumanReview !== true) fail('operation');
  return freeze({ kind: 'spatial-cleanup-operation', version: 1, target: parseTarget(object.target), source: parseSource(object.source), mask: parseSpatialCleanupMaskDescriptorV1(object.mask), action: 'content-aware-fill', output: 'new-png', requiresHumanReview: true });
}
export function parseSpatialCleanupApprovalV1(value: unknown): SpatialCleanupApprovalV1 {
  const object = strictObject(value, ['kind', 'version', 'operationFingerprint', 'targetFingerprint', 'sourceFingerprint', 'maskFingerprint', 'reviewedResultDigest', 'approvedAt']);
  if (object.kind !== 'spatial-cleanup-human-approval' || object.version !== 1) fail('approval');
  return freeze({ kind: 'spatial-cleanup-human-approval', version: 1, operationFingerprint: digest(object.operationFingerprint, 'operationFingerprint'), targetFingerprint: digest(object.targetFingerprint, 'targetFingerprint'), sourceFingerprint: digest(object.sourceFingerprint, 'sourceFingerprint'), maskFingerprint: digest(object.maskFingerprint, 'maskFingerprint'), reviewedResultDigest: digest(object.reviewedResultDigest, 'reviewedResultDigest'), approvedAt: iso(object.approvedAt, 'approvedAt') });
}
export function parseSpatialCleanupExecutionReceiptV1(value: unknown): SpatialCleanupExecutionReceiptV1 {
  const object = strictObject(value, ['kind', 'version', 'operationFingerprint', 'targetFingerprint', 'sourceFingerprint', 'maskFingerprint', 'revisionBefore', 'revisionAfter', 'executionBounds', 'outputDigest', 'executedAt', 'runtimeDocumentId', 'runtimeLayerId'], ['kind', 'version', 'operationFingerprint', 'targetFingerprint', 'sourceFingerprint', 'maskFingerprint', 'revisionBefore', 'revisionAfter', 'executionBounds', 'outputDigest', 'executedAt']);
  if (object.kind !== 'spatial-cleanup-execution-receipt' || object.version !== 1) fail('receipt');
  const revisionBefore = integer(object.revisionBefore, 'revisionBefore'), revisionAfter = integer(object.revisionAfter, 'revisionAfter');
  if (!exactRevision(revisionBefore, revisionAfter)) fail('revisions');
  const runtimeDocumentId = Object.prototype.hasOwnProperty.call(object, 'runtimeDocumentId') ? text(object.runtimeDocumentId, 'runtimeDocumentId') : undefined;
  const runtimeLayerId = Object.prototype.hasOwnProperty.call(object, 'runtimeLayerId') ? text(object.runtimeLayerId, 'runtimeLayerId') : undefined;
  if ((runtimeDocumentId !== undefined && !id.test(runtimeDocumentId)) || (runtimeLayerId !== undefined && !id.test(runtimeLayerId))) fail('runtime evidence');
  return freeze({ kind: 'spatial-cleanup-execution-receipt', version: 1, operationFingerprint: digest(object.operationFingerprint, 'operationFingerprint'), targetFingerprint: digest(object.targetFingerprint, 'targetFingerprint'), sourceFingerprint: digest(object.sourceFingerprint, 'sourceFingerprint'), maskFingerprint: digest(object.maskFingerprint, 'maskFingerprint'), revisionBefore, revisionAfter, executionBounds: parseBounds(object.executionBounds, SPATIAL_CLEANUP_MAX_DIMENSION, SPATIAL_CLEANUP_MAX_DIMENSION), outputDigest: digest(object.outputDigest, 'outputDigest'), executedAt: iso(object.executedAt, 'executedAt'), ...(runtimeDocumentId ? { runtimeDocumentId } : {}), ...(runtimeLayerId ? { runtimeLayerId } : {}) });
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
  const input = new Uint8Array(bytes);
  const digestBytes = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', input));
  return Array.from(digestBytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
export async function fingerprintSpatialCleanupV1(value: unknown): Promise<string> {
  // Spatial cleanup fingerprints name contract records, never arbitrary JSON
  // containers. In particular, accepting a dense array here weakens the
  // object-only precondition used by approval and receipt bindings.
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail('fingerprint expected plain object');
  return sha256Text(canonicalStableJson(value, AUTOMATION_CORE_BUDGETS.parser));
}
export const fingerprintSpatialCleanupOperationV1 = async (value: unknown): Promise<string> => fingerprintSpatialCleanupV1(parseSpatialCleanupOperationV1(value));

export async function createSpatialCleanupApprovalV1(value: { operation: unknown; reviewedResultDigest: string; approvedAt: string }): Promise<SpatialCleanupApprovalV1> {
  const input = strictObject(value, ['operation', 'reviewedResultDigest', 'approvedAt']);
  const operation = parseSpatialCleanupOperationV1(input.operation);
  const reviewedResultDigest = digest(input.reviewedResultDigest, 'reviewedResultDigest'), approvedAt = iso(input.approvedAt, 'approvedAt');
  // Do not await an Array here: Array inherits Object.prototype and would be
  // another thenable-assimilation boundary under prototype pollution.
  const operationFingerprint = await fingerprintSpatialCleanupV1(operation);
  const targetFingerprint = await fingerprintSpatialCleanupV1(operation.target);
  const sourceFingerprint = await fingerprintSpatialCleanupV1(operation.source);
  const maskFingerprint = await fingerprintSpatialCleanupV1(operation.mask);
  return asyncAuthorityResult({ kind: 'spatial-cleanup-human-approval', version: 1, operationFingerprint, targetFingerprint, sourceFingerprint, maskFingerprint, reviewedResultDigest, approvedAt });
}

/**
 * Creates a receipt from observed local execution facts. Authority fingerprints
 * and bounds are derived here, never accepted from a caller-provided receipt.
 */
export async function createSpatialCleanupExecutionReceiptV1(value: {
  operation: unknown; approval: unknown; revisionBefore: number; revisionAfter: number; outputDigest: string; executedAt: string;
  runtimeDocumentId?: string; runtimeLayerId?: string;
}): Promise<SpatialCleanupExecutionReceiptV1> {
  const input = strictObject(value, ['operation', 'approval', 'revisionBefore', 'revisionAfter', 'outputDigest', 'executedAt', 'runtimeDocumentId', 'runtimeLayerId'], ['operation', 'approval', 'revisionBefore', 'revisionAfter', 'outputDigest', 'executedAt']);
  // All caller-controlled values are parsed/copied before the first crypto await.
  const operation = parseSpatialCleanupOperationV1(input.operation), approval = parseSpatialCleanupApprovalV1(input.approval);
  const revisionBefore = integer(input.revisionBefore, 'revisionBefore'), revisionAfter = integer(input.revisionAfter, 'revisionAfter');
  if (!exactRevision(revisionBefore, revisionAfter)) fail('revisions');
  const outputDigest = digest(input.outputDigest, 'outputDigest'), executedAt = iso(input.executedAt, 'executedAt');
  const runtimeDocumentId = Object.prototype.hasOwnProperty.call(input, 'runtimeDocumentId') ? text(input.runtimeDocumentId, 'runtimeDocumentId') : undefined;
  const runtimeLayerId = Object.prototype.hasOwnProperty.call(input, 'runtimeLayerId') ? text(input.runtimeLayerId, 'runtimeLayerId') : undefined;
  if ((runtimeDocumentId !== undefined && !id.test(runtimeDocumentId)) || (runtimeLayerId !== undefined && !id.test(runtimeLayerId))) fail('runtime evidence');
  const operationFingerprint = await fingerprintSpatialCleanupV1(operation);
  const targetFingerprint = await fingerprintSpatialCleanupV1(operation.target);
  const sourceFingerprint = await fingerprintSpatialCleanupV1(operation.source);
  const maskFingerprint = await fingerprintSpatialCleanupV1(operation.mask);
  if (approval.operationFingerprint !== operationFingerprint || approval.targetFingerprint !== targetFingerprint || approval.sourceFingerprint !== sourceFingerprint || approval.maskFingerprint !== maskFingerprint || outputDigest !== approval.reviewedResultDigest) fail('receipt binding');
  return asyncAuthorityResult({ kind: 'spatial-cleanup-execution-receipt', version: 1, operationFingerprint, targetFingerprint, sourceFingerprint, maskFingerprint, revisionBefore, revisionAfter, executionBounds: { ...operation.mask.bounds }, outputDigest, executedAt, ...(runtimeDocumentId ? { runtimeDocumentId } : {}), ...(runtimeLayerId ? { runtimeLayerId } : {}) });
}

export async function verifySpatialCleanupOperationV1(value: unknown): Promise<VerifiedSpatialCleanupOperationV1> {
  return asyncAuthorityResult(parseSpatialCleanupOperationV1(value)) as VerifiedSpatialCleanupOperationV1;
}
export async function verifySpatialCleanupApprovalV1(value: unknown, operationValue: unknown): Promise<VerifiedSpatialCleanupApprovalV1> {
  const approval = parseSpatialCleanupApprovalV1(value), operation = parseSpatialCleanupOperationV1(operationValue);
  const operationFingerprint = await fingerprintSpatialCleanupV1(operation);
  const targetFingerprint = await fingerprintSpatialCleanupV1(operation.target);
  const sourceFingerprint = await fingerprintSpatialCleanupV1(operation.source);
  const maskFingerprint = await fingerprintSpatialCleanupV1(operation.mask);
  if (approval.operationFingerprint !== operationFingerprint || approval.targetFingerprint !== targetFingerprint || approval.sourceFingerprint !== sourceFingerprint || approval.maskFingerprint !== maskFingerprint) fail('approval binding');
  return asyncAuthorityResult(approval) as VerifiedSpatialCleanupApprovalV1;
}
export async function verifySpatialCleanupExecutionReceiptV1(value: unknown, operationValue: unknown, approvalValue: unknown): Promise<VerifiedSpatialCleanupExecutionReceiptV1> {
  const receipt = parseSpatialCleanupExecutionReceiptV1(value), operation = parseSpatialCleanupOperationV1(operationValue), approval = parseSpatialCleanupApprovalV1(approvalValue);
  const operationFingerprint = await fingerprintSpatialCleanupV1(operation);
  const targetFingerprint = await fingerprintSpatialCleanupV1(operation.target);
  const sourceFingerprint = await fingerprintSpatialCleanupV1(operation.source);
  const maskFingerprint = await fingerprintSpatialCleanupV1(operation.mask);
  if (!exactRevision(receipt.revisionBefore, receipt.revisionAfter) || approval.operationFingerprint !== operationFingerprint || approval.targetFingerprint !== targetFingerprint || approval.sourceFingerprint !== sourceFingerprint || approval.maskFingerprint !== maskFingerprint || receipt.operationFingerprint !== operationFingerprint || receipt.targetFingerprint !== targetFingerprint || receipt.sourceFingerprint !== sourceFingerprint || receipt.maskFingerprint !== maskFingerprint || receipt.executionBounds.left !== operation.mask.bounds.left || receipt.executionBounds.top !== operation.mask.bounds.top || receipt.executionBounds.right !== operation.mask.bounds.right || receipt.executionBounds.bottom !== operation.mask.bounds.bottom || receipt.outputDigest !== approval.reviewedResultDigest) fail('receipt binding');
  return asyncAuthorityResult(receipt) as VerifiedSpatialCleanupExecutionReceiptV1;
}
