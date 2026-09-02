/** Local-segmentation background-complement Regional Blur receipt contract. */
import { AUTOMATION_CORE_BUDGETS, canonicalStableJson, sha256Bytes } from '@/lib/automation/core/index';
import { parseSpatialTreatmentOperationV3, type SpatialTreatmentOperationV3 } from './spatialTreatmentV3';

const HASH = /^[a-f0-9]{64}$/;
const APPLICATION = 'stored-subject-alpha8-to-background-binary-complement-v1' as const;
const BASIS = 'pre-post-full-resolution-composite-png-decoded-rgba8-background-complement-v2' as const;
type Plain = Record<string, unknown>;

function strict(value: unknown, keys: readonly string[]): Plain {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
    || Object.getOwnPropertySymbols(value).length !== 0) throw new Error('Invalid spatial treatment V4: object shape');
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Object.keys(descriptors).length !== keys.length || keys.some((key) => !Object.prototype.hasOwnProperty.call(descriptors, key))) throw new Error('Invalid spatial treatment V4: object keys');
  const copy = Object.create(null) as Plain;
  for (const key of keys) {
    const descriptor = descriptors[key];
    if (!descriptor || !('value' in descriptor) || descriptor.get || descriptor.set || !descriptor.enumerable) throw new Error('Invalid spatial treatment V4: accessor');
    copy[key] = descriptor.value;
  }
  return copy;
}
function integer(value: unknown): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid spatial treatment V4: integer'); return value; }
function digest(value: unknown): string { if (typeof value !== 'string' || !HASH.test(value)) throw new Error('Invalid spatial treatment V4: digest'); return value; }
function iso(value: unknown): string { if (typeof value !== 'string' || Number.isNaN(Date.parse(value)) || new Date(value).toISOString() !== value) throw new Error('Invalid spatial treatment V4: timestamp'); return value; }
/** Newly-built DTOs never inherit ambient `then`/`toJSON` prototype hooks. */
function dto<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return Object.freeze(value.map((item) => dto(item))) as T;
  const result = Object.create(null) as Record<string, unknown>;
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if ('value' in descriptor) result[key] = dto(descriptor.value);
  }
  return Object.freeze(result) as T;
}

export interface SpatialTreatmentV4 extends Omit<SpatialTreatmentOperationV3, 'version'> {
  readonly version: 4;
  readonly segmentation: Readonly<{
    storedSubjectMaskDigest: string; acceptedProvenanceDigest: string;
    application: typeof APPLICATION; derivedSelectedPixelCount: number; derivedCoverage: number;
    derivedBounds: Readonly<{ left: number; top: number; right: number; bottom: number }>;
    verificationBasis: typeof BASIS;
  }>;
}
export interface SpatialTreatmentApprovalV4 { readonly kind: 'spatial-treatment-human-approval'; readonly version: 4; readonly operationFingerprint: string; readonly reviewedResultDigest: string; readonly approvedAt: string; }
export interface SpatialTreatmentExecutionReceiptV4 { readonly kind: 'spatial-treatment-execution-receipt'; readonly version: 4; readonly operationFingerprint: string; readonly revisionBefore: number; readonly revisionAfter: number; readonly outputDigest: string; readonly verificationBasis: typeof BASIS; readonly executedAt: string; }

export function parseSpatialTreatmentOperationV4(value: unknown): SpatialTreatmentV4 {
  const raw = strict(value, ['kind', 'version', 'target', 'source', 'mask', 'treatment', 'output', 'requiresHumanReview', 'segmentation']);
  if (raw.version !== 4) throw new Error('Invalid spatial treatment V4: version');
  const base = parseSpatialTreatmentOperationV3({ kind: raw.kind, version: 3, target: raw.target, source: raw.source, mask: raw.mask, treatment: raw.treatment, output: raw.output, requiresHumanReview: raw.requiresHumanReview });
  const s = strict(raw.segmentation, ['storedSubjectMaskDigest', 'acceptedProvenanceDigest', 'application', 'derivedSelectedPixelCount', 'derivedCoverage', 'derivedBounds', 'verificationBasis']);
  const bounds = strict(s.derivedBounds, ['left', 'top', 'right', 'bottom']);
  const left = integer(bounds.left), top = integer(bounds.top), right = integer(bounds.right), bottom = integer(bounds.bottom);
  const selected = integer(s.derivedSelectedPixelCount);
  if (selected < 1 || left >= right || top >= bottom || typeof s.derivedCoverage !== 'number' || !Number.isFinite(s.derivedCoverage) || s.derivedCoverage <= 0.5 || s.derivedCoverage >= 1 || s.application !== APPLICATION || s.verificationBasis !== BASIS) throw new Error('Invalid spatial treatment V4: segmentation semantics');
  const pixelCount = base.mask.width * base.mask.height;
  const expectedSelected = pixelCount - base.mask.selectedPixelCount;
  if (s.storedSubjectMaskDigest !== base.mask.sha256 || selected !== expectedSelected || selected > pixelCount || Math.abs(s.derivedCoverage - selected / pixelCount) > Number.EPSILON || right > base.mask.width || bottom > base.mask.height) throw new Error('Invalid spatial treatment V4: derived coverage');
  return dto({ ...base, version: 4, segmentation: { storedSubjectMaskDigest: digest(s.storedSubjectMaskDigest), acceptedProvenanceDigest: digest(s.acceptedProvenanceDigest), application: APPLICATION, derivedSelectedPixelCount: selected, derivedCoverage: s.derivedCoverage, derivedBounds: { left, top, right, bottom }, verificationBasis: BASIS } });
}
export function canonicalSpatialTreatmentV4Json(value: unknown): string { return canonicalStableJson(value, AUTOMATION_CORE_BUDGETS.parser); }
export async function fingerprintSpatialTreatmentV4(value: unknown): Promise<string> { return sha256Bytes(new TextEncoder().encode(canonicalSpatialTreatmentV4Json(dto({ domain: 'gimpshop-web:spatial-treatment-v4', operation: parseSpatialTreatmentOperationV4(value) })))); }
export async function createSpatialTreatmentApprovalV4(value: { operation: unknown; reviewedResultDigest: string; approvedAt: string }): Promise<SpatialTreatmentApprovalV4> { const input = strict(value, ['operation', 'reviewedResultDigest', 'approvedAt']); const operation = parseSpatialTreatmentOperationV4(input.operation); return dto({ kind: 'spatial-treatment-human-approval', version: 4, operationFingerprint: await fingerprintSpatialTreatmentV4(operation), reviewedResultDigest: digest(input.reviewedResultDigest), approvedAt: iso(input.approvedAt) }); }
export function parseSpatialTreatmentApprovalV4(value: unknown): SpatialTreatmentApprovalV4 { const raw = strict(value, ['kind', 'version', 'operationFingerprint', 'reviewedResultDigest', 'approvedAt']); if (raw.kind !== 'spatial-treatment-human-approval' || raw.version !== 4) throw new Error('Invalid spatial treatment V4: approval'); return dto({ kind: raw.kind, version: 4, operationFingerprint: digest(raw.operationFingerprint), reviewedResultDigest: digest(raw.reviewedResultDigest), approvedAt: iso(raw.approvedAt) }); }
export async function createSpatialTreatmentExecutionReceiptV4(value: { operation: unknown; approval: unknown; revisionBefore: number; revisionAfter: number; outputDigest: string; executedAt: string }): Promise<SpatialTreatmentExecutionReceiptV4> { const input = strict(value, ['operation', 'approval', 'revisionBefore', 'revisionAfter', 'outputDigest', 'executedAt']); const operation = parseSpatialTreatmentOperationV4(input.operation); const approval = parseSpatialTreatmentApprovalV4(input.approval); const before = integer(input.revisionBefore), after = integer(input.revisionAfter), fingerprint = await fingerprintSpatialTreatmentV4(operation); if (after !== before + 1 || approval.operationFingerprint !== fingerprint || approval.reviewedResultDigest !== digest(input.outputDigest)) throw new Error('Invalid spatial treatment V4: receipt binding'); return dto({ kind: 'spatial-treatment-execution-receipt', version: 4, operationFingerprint: fingerprint, revisionBefore: before, revisionAfter: after, outputDigest: digest(input.outputDigest), verificationBasis: BASIS, executedAt: iso(input.executedAt) }); }
export function parseSpatialTreatmentExecutionReceiptV4(value: unknown): SpatialTreatmentExecutionReceiptV4 { const raw = strict(value, ['kind', 'version', 'operationFingerprint', 'revisionBefore', 'revisionAfter', 'outputDigest', 'verificationBasis', 'executedAt']); const before = integer(raw.revisionBefore), after = integer(raw.revisionAfter); if (raw.kind !== 'spatial-treatment-execution-receipt' || raw.version !== 4 || after !== before + 1 || raw.verificationBasis !== BASIS) throw new Error('Invalid spatial treatment V4: receipt'); return dto({ kind: raw.kind, version: 4, operationFingerprint: digest(raw.operationFingerprint), revisionBefore: before, revisionAfter: after, outputDigest: digest(raw.outputDigest), verificationBasis: BASIS, executedAt: iso(raw.executedAt) }); }
