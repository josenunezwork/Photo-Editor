/**
 * V3 local regional Gaussian blur authority.
 *
 * The operation is intentionally closed: it only represents the one reviewed
 * GEGL-compatible blur below.  It is separate from V1 and V2 so a receipt from
 * another treatment family can never become authority for a blur.
 */
import {
  parseSpatialCleanupOperationV1,
  type SpatialCleanupMaskDescriptorV1,
  type SpatialCleanupSourceV1,
  type SpatialCleanupTargetV1,
} from './spatialCleanup';

export interface SpatialTreatmentV3 {
  kind: 'regional-gaussian-blur-v1';
  stdDevXSourcePx: 8;
  stdDevYSourcePx: 8;
  kernel: 'gegl-fir-normalized-v1';
  edgeMode: 'clamp';
  colorSpace: 'linear-srgb';
  alphaMode: 'premultiplied';
  maskBlend: 'document-alpha8-source-center-premultiplied-v1';
  privacyClass: 'cosmetic-only-not-redaction';
}
export interface SpatialTreatmentOperationV3 {
  kind: 'spatial-treatment-operation'; version: 3; target: SpatialCleanupTargetV1; source: SpatialCleanupSourceV1;
  mask: SpatialCleanupMaskDescriptorV1; treatment: SpatialTreatmentV3; output: 'new-png'; requiresHumanReview: true;
}
export interface SpatialTreatmentApprovalV3 {
  kind: 'spatial-treatment-human-approval'; version: 3; operationFingerprint: string; targetFingerprint: string;
  sourceFingerprint: string; maskFingerprint: string; reviewedResultDigest: string; approvedAt: string;
}
export interface SpatialTreatmentExecutionReceiptV3 {
  kind: 'spatial-treatment-execution-receipt'; version: 3; operationFingerprint: string; targetFingerprint: string;
  sourceFingerprint: string; maskFingerprint: string; revisionBefore: number; revisionAfter: number;
  executionBounds: { left: number; top: number; right: number; bottom: number }; outputDigest: string; executedAt: string;
  evidence: {
    renderPrecision: 'float16' | 'uint8';
    outputEncoding: 'png-srgb8';
    unselectedSrgb8Verified: true;
    verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-v1';
  };
  runtimeDocumentId?: string; runtimeLayerId?: string;
}
declare const verifiedOperation: unique symbol;
declare const verifiedApproval: unique symbol;
declare const verifiedReceipt: unique symbol;
export type VerifiedSpatialTreatmentOperationV3 = SpatialTreatmentOperationV3 & { readonly [verifiedOperation]: true };
export type VerifiedSpatialTreatmentApprovalV3 = SpatialTreatmentApprovalV3 & { readonly [verifiedApproval]: true };
export type VerifiedSpatialTreatmentExecutionReceiptV3 = SpatialTreatmentExecutionReceiptV3 & { readonly [verifiedReceipt]: true };

type Plain = Record<string, unknown>;
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const fail = (message: string): never => { throw new Error(`Invalid spatial treatment V3: ${message}`); };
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
  } catch (error) { if (error instanceof Error && error.message.startsWith('Invalid spatial treatment V3:')) throw error; return fail('object inspection'); }
}
function text(value: unknown, label: string): string { return typeof value === 'string' ? value : fail(label); }
function digest(value: unknown, label: string): string { const result = text(value, label); return HASH.test(result) ? result : fail(label); }
function integer(value: unknown, label: string): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) fail(label); const result = value as number; return result === 0 ? 0 : result; }
function exactRevision(before: number, after: number): boolean { return before !== Number.MAX_SAFE_INTEGER && after === before + 1; }
function iso(value: unknown, label: string): string { const result = text(value, label); return !Number.isNaN(Date.parse(result)) && new Date(result).toISOString() === result ? result : fail(label); }
function freeze<T>(value: T): T { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value as Record<string, unknown>)) freeze(child); } return value; }
/** Do not let an inherited Promise-like `then` alter an authority result. */
function asyncResult<T extends object>(value: T): T { return freeze(Object.assign(Object.create(null) as T, value)); }
function parseTreatment(value: unknown): SpatialTreatmentV3 {
  const object = strictObject(value, ['kind', 'stdDevXSourcePx', 'stdDevYSourcePx', 'kernel', 'edgeMode', 'colorSpace', 'alphaMode', 'maskBlend', 'privacyClass']);
  if (object.kind !== 'regional-gaussian-blur-v1' || object.stdDevXSourcePx !== 8 || object.stdDevYSourcePx !== 8 || object.kernel !== 'gegl-fir-normalized-v1' || object.edgeMode !== 'clamp' || object.colorSpace !== 'linear-srgb' || object.alphaMode !== 'premultiplied' || object.maskBlend !== 'document-alpha8-source-center-premultiplied-v1' || object.privacyClass !== 'cosmetic-only-not-redaction') fail('treatment');
  return freeze({ kind: 'regional-gaussian-blur-v1', stdDevXSourcePx: 8, stdDevYSourcePx: 8, kernel: 'gegl-fir-normalized-v1', edgeMode: 'clamp', colorSpace: 'linear-srgb', alphaMode: 'premultiplied', maskBlend: 'document-alpha8-source-center-premultiplied-v1', privacyClass: 'cosmetic-only-not-redaction' });
}
function parseBounds(value: unknown): SpatialTreatmentExecutionReceiptV3['executionBounds'] {
  const object = strictObject(value, ['left', 'top', 'right', 'bottom']); const left = integer(object.left, 'bounds.left'), top = integer(object.top, 'bounds.top'), right = integer(object.right, 'bounds.right'), bottom = integer(object.bottom, 'bounds.bottom');
  if (left >= right || top >= bottom) fail('bounds'); return freeze({ left, top, right, bottom });
}
function parseEvidence(value: unknown): SpatialTreatmentExecutionReceiptV3['evidence'] {
  const object = strictObject(value, ['renderPrecision', 'outputEncoding', 'unselectedSrgb8Verified', 'verificationBasis']);
  if ((object.renderPrecision !== 'float16' && object.renderPrecision !== 'uint8') || object.outputEncoding !== 'png-srgb8' || object.unselectedSrgb8Verified !== true || object.verificationBasis !== 'pre-post-full-resolution-composite-png-decoded-rgba8-v1') fail('evidence');
  const renderPrecision = object.renderPrecision as 'float16' | 'uint8';
  return freeze({ renderPrecision, outputEncoding: 'png-srgb8', unselectedSrgb8Verified: true, verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-v1' });
}
export function parseSpatialTreatmentOperationV3(value: unknown): SpatialTreatmentOperationV3 {
  const object = strictObject(value, ['kind', 'version', 'target', 'source', 'mask', 'treatment', 'output', 'requiresHumanReview']);
  if (object.kind !== 'spatial-treatment-operation' || object.version !== 3 || object.output !== 'new-png' || object.requiresHumanReview !== true) fail('operation');
  // V1 remains the public authority for target/source/mask descriptor parsing.
  // Its result is only a validated descriptor carrier here, never an action
  // that V3 can execute.
  const inherited = parseSpatialCleanupOperationV1({
    kind: 'spatial-cleanup-operation', version: 1, target: object.target, source: object.source,
    mask: object.mask, action: 'content-aware-fill', output: 'new-png', requiresHumanReview: true,
  });
  return freeze({ kind: 'spatial-treatment-operation', version: 3, target: inherited.target, source: inherited.source, mask: inherited.mask, treatment: parseTreatment(object.treatment), output: 'new-png', requiresHumanReview: true });
}
export function parseSpatialTreatmentApprovalV3(value: unknown): SpatialTreatmentApprovalV3 {
  const object = strictObject(value, ['kind', 'version', 'operationFingerprint', 'targetFingerprint', 'sourceFingerprint', 'maskFingerprint', 'reviewedResultDigest', 'approvedAt']);
  if (object.kind !== 'spatial-treatment-human-approval' || object.version !== 3) fail('approval');
  return freeze({ kind: 'spatial-treatment-human-approval', version: 3, operationFingerprint: digest(object.operationFingerprint, 'operationFingerprint'), targetFingerprint: digest(object.targetFingerprint, 'targetFingerprint'), sourceFingerprint: digest(object.sourceFingerprint, 'sourceFingerprint'), maskFingerprint: digest(object.maskFingerprint, 'maskFingerprint'), reviewedResultDigest: digest(object.reviewedResultDigest, 'reviewedResultDigest'), approvedAt: iso(object.approvedAt, 'approvedAt') });
}
export function parseSpatialTreatmentExecutionReceiptV3(value: unknown): SpatialTreatmentExecutionReceiptV3 {
  const object = strictObject(value, ['kind', 'version', 'operationFingerprint', 'targetFingerprint', 'sourceFingerprint', 'maskFingerprint', 'revisionBefore', 'revisionAfter', 'executionBounds', 'outputDigest', 'executedAt', 'evidence', 'runtimeDocumentId', 'runtimeLayerId'], ['kind', 'version', 'operationFingerprint', 'targetFingerprint', 'sourceFingerprint', 'maskFingerprint', 'revisionBefore', 'revisionAfter', 'executionBounds', 'outputDigest', 'executedAt', 'evidence']);
  if (object.kind !== 'spatial-treatment-execution-receipt' || object.version !== 3) fail('receipt');
  const revisionBefore = integer(object.revisionBefore, 'revisionBefore'), revisionAfter = integer(object.revisionAfter, 'revisionAfter'); if (!exactRevision(revisionBefore, revisionAfter)) fail('revisions');
  const runtimeDocumentId = Object.prototype.hasOwnProperty.call(object, 'runtimeDocumentId') ? text(object.runtimeDocumentId, 'runtimeDocumentId') : undefined;
  const runtimeLayerId = Object.prototype.hasOwnProperty.call(object, 'runtimeLayerId') ? text(object.runtimeLayerId, 'runtimeLayerId') : undefined;
  if ((runtimeDocumentId !== undefined && !ID.test(runtimeDocumentId)) || (runtimeLayerId !== undefined && !ID.test(runtimeLayerId))) fail('runtime evidence');
  return freeze({ kind: 'spatial-treatment-execution-receipt', version: 3, operationFingerprint: digest(object.operationFingerprint, 'operationFingerprint'), targetFingerprint: digest(object.targetFingerprint, 'targetFingerprint'), sourceFingerprint: digest(object.sourceFingerprint, 'sourceFingerprint'), maskFingerprint: digest(object.maskFingerprint, 'maskFingerprint'), revisionBefore, revisionAfter, executionBounds: parseBounds(object.executionBounds), outputDigest: digest(object.outputDigest, 'outputDigest'), executedAt: iso(object.executedAt, 'executedAt'), evidence: parseEvidence(object.evidence), ...(runtimeDocumentId ? { runtimeDocumentId } : {}), ...(runtimeLayerId ? { runtimeLayerId } : {}) });
}
function stableJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : fail('nonfinite canonical value');
  if (Array.isArray(value)) fail('arrays are not part of this contract');
  if (value && typeof value === 'object') { const object = strictObject(value, Object.keys(value)); return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(',')}}`; }
  return fail('canonical value');
}
async function sha256Bytes(bytes: Uint8Array): Promise<string> { if (!globalThis.crypto?.subtle) throw new Error('WebCrypto SHA-256 is unavailable'); const result = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes))); return Array.from(result, (byte) => byte.toString(16).padStart(2, '0')).join(''); }
async function sha256(value: unknown): Promise<string> { return sha256Bytes(new TextEncoder().encode(`gimpshop-spatial-treatment-v3\u0000${stableJson(value)}`)); }
export const fingerprintSpatialTreatmentV3 = async (value: unknown): Promise<string> => sha256(value);
export const fingerprintSpatialTreatmentOperationV3 = async (value: unknown): Promise<string> => sha256(parseSpatialTreatmentOperationV3(value));
export async function createSpatialTreatmentApprovalV3(value: { operation: unknown; reviewedResultDigest: string; approvedAt: string }): Promise<SpatialTreatmentApprovalV3> {
  const input = strictObject(value, ['operation', 'reviewedResultDigest', 'approvedAt']); const operation = parseSpatialTreatmentOperationV3(input.operation); const reviewedResultDigest = digest(input.reviewedResultDigest, 'reviewedResultDigest'); const approvedAt = iso(input.approvedAt, 'approvedAt');
  const operationFingerprint = await sha256(operation), targetFingerprint = await sha256(operation.target), sourceFingerprint = await sha256(operation.source), maskFingerprint = await sha256(operation.mask);
  return asyncResult({ kind: 'spatial-treatment-human-approval', version: 3, operationFingerprint, targetFingerprint, sourceFingerprint, maskFingerprint, reviewedResultDigest, approvedAt });
}
export async function createSpatialTreatmentExecutionReceiptV3(value: { operation: unknown; approval: unknown; revisionBefore: number; revisionAfter: number; outputDigest: string; executedAt: string; evidence: SpatialTreatmentExecutionReceiptV3['evidence']; runtimeDocumentId?: string; runtimeLayerId?: string }): Promise<SpatialTreatmentExecutionReceiptV3> {
  const input = strictObject(value, ['operation', 'approval', 'revisionBefore', 'revisionAfter', 'outputDigest', 'executedAt', 'evidence', 'runtimeDocumentId', 'runtimeLayerId'], ['operation', 'approval', 'revisionBefore', 'revisionAfter', 'outputDigest', 'executedAt', 'evidence']); const operation = parseSpatialTreatmentOperationV3(input.operation); const approval = parseSpatialTreatmentApprovalV3(input.approval);
  const revisionBefore = integer(input.revisionBefore, 'revisionBefore'), revisionAfter = integer(input.revisionAfter, 'revisionAfter'); if (!exactRevision(revisionBefore, revisionAfter)) fail('revisions'); const outputDigest = digest(input.outputDigest, 'outputDigest'), executedAt = iso(input.executedAt, 'executedAt'), evidence = parseEvidence(input.evidence);
  const runtimeDocumentId = Object.prototype.hasOwnProperty.call(input, 'runtimeDocumentId') ? text(input.runtimeDocumentId, 'runtimeDocumentId') : undefined; const runtimeLayerId = Object.prototype.hasOwnProperty.call(input, 'runtimeLayerId') ? text(input.runtimeLayerId, 'runtimeLayerId') : undefined; if ((runtimeDocumentId !== undefined && !ID.test(runtimeDocumentId)) || (runtimeLayerId !== undefined && !ID.test(runtimeLayerId))) fail('runtime evidence');
  const operationFingerprint = await sha256(operation), targetFingerprint = await sha256(operation.target), sourceFingerprint = await sha256(operation.source), maskFingerprint = await sha256(operation.mask);
  if (approval.operationFingerprint !== operationFingerprint || approval.targetFingerprint !== targetFingerprint || approval.sourceFingerprint !== sourceFingerprint || approval.maskFingerprint !== maskFingerprint || approval.reviewedResultDigest !== outputDigest) fail('receipt binding');
  return asyncResult({ kind: 'spatial-treatment-execution-receipt', version: 3, operationFingerprint, targetFingerprint, sourceFingerprint, maskFingerprint, revisionBefore, revisionAfter, executionBounds: { ...operation.mask.bounds }, outputDigest, executedAt, evidence, ...(runtimeDocumentId ? { runtimeDocumentId } : {}), ...(runtimeLayerId ? { runtimeLayerId } : {}) });
}
export async function verifySpatialTreatmentOperationV3(value: unknown): Promise<VerifiedSpatialTreatmentOperationV3> { return asyncResult(parseSpatialTreatmentOperationV3(value)) as VerifiedSpatialTreatmentOperationV3; }
export async function verifySpatialTreatmentApprovalV3(value: unknown, operationValue: unknown): Promise<VerifiedSpatialTreatmentApprovalV3> { const approval = parseSpatialTreatmentApprovalV3(value), operation = parseSpatialTreatmentOperationV3(operationValue); const operationFingerprint = await sha256(operation), targetFingerprint = await sha256(operation.target), sourceFingerprint = await sha256(operation.source), maskFingerprint = await sha256(operation.mask); if (approval.operationFingerprint !== operationFingerprint || approval.targetFingerprint !== targetFingerprint || approval.sourceFingerprint !== sourceFingerprint || approval.maskFingerprint !== maskFingerprint) fail('approval binding'); return asyncResult(approval) as VerifiedSpatialTreatmentApprovalV3; }
export async function verifySpatialTreatmentExecutionReceiptV3(value: unknown, operationValue: unknown, approvalValue: unknown): Promise<VerifiedSpatialTreatmentExecutionReceiptV3> { const receipt = parseSpatialTreatmentExecutionReceiptV3(value), operation = parseSpatialTreatmentOperationV3(operationValue), approval = parseSpatialTreatmentApprovalV3(approvalValue); const verifiedApproval = await verifySpatialTreatmentApprovalV3(approval, operation); const operationFingerprint = await sha256(operation), targetFingerprint = await sha256(operation.target), sourceFingerprint = await sha256(operation.source), maskFingerprint = await sha256(operation.mask); const bounds = operation.mask.bounds; if (!exactRevision(receipt.revisionBefore, receipt.revisionAfter) || receipt.operationFingerprint !== operationFingerprint || receipt.targetFingerprint !== targetFingerprint || receipt.sourceFingerprint !== sourceFingerprint || receipt.maskFingerprint !== maskFingerprint || receipt.executionBounds.left !== bounds.left || receipt.executionBounds.top !== bounds.top || receipt.executionBounds.right !== bounds.right || receipt.executionBounds.bottom !== bounds.bottom || receipt.outputDigest !== verifiedApproval.reviewedResultDigest) fail('receipt binding'); return asyncResult(receipt) as VerifiedSpatialTreatmentExecutionReceiptV3; }
