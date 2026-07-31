/** Fixed-shape, pixel-free V3 regional blur receipt export. */
import {
  parseSpatialTreatmentApprovalV3, parseSpatialTreatmentExecutionReceiptV3, parseSpatialTreatmentOperationV3,
  verifySpatialTreatmentApprovalV3, verifySpatialTreatmentExecutionReceiptV3,
  type SpatialTreatmentApprovalV3, type SpatialTreatmentExecutionReceiptV3, type SpatialTreatmentOperationV3,
} from './spatialTreatmentV3';

export interface SpatialTreatmentReceiptExportV3 { readonly kind: 'spatial-treatment-receipt-export'; readonly version: 3; readonly filename: string; readonly mimeType: 'application/json'; readonly text: string; readonly receipt: Readonly<Record<string, unknown>>; }
const string = (value: string): string => JSON.stringify(value);
function encode(receipt: Readonly<Record<string, unknown>>): string {
  const target = receipt.target as SpatialTreatmentOperationV3['target']; const source = receipt.source as SpatialTreatmentOperationV3['source']; const mask = receipt.mask as SpatialTreatmentOperationV3['mask']; const operation = receipt.operation as { fingerprint: string }; const approval = receipt.approval as SpatialTreatmentApprovalV3; const execution = receipt.execution as Omit<SpatialTreatmentExecutionReceiptV3, 'runtimeDocumentId' | 'runtimeLayerId'>;
  const bounds = (value: { left: number; top: number; right: number; bottom: number }) => `{"left":${value.left},"top":${value.top},"right":${value.right},"bottom":${value.bottom}}`;
  const sourceText = source.kind === 'handle' ? `{"kind":"handle","witness":{"kind":${string(source.witness.kind)},"byteLength":${source.witness.byteLength},"lastModified":${source.witness.lastModified},"sha256":${string(source.witness.sha256)}}}` : `{"kind":"snapshot-content-v1","tileDocumentId":${string(source.tileDocumentId)},"sha256":${string(source.sha256)}}`;
  return `{
  "kind": "spatial-treatment-local-receipt-export",
  "version": 3,
  "disclosures": {"scope":"local-human-approved-regional-gaussian-blur","durableIdentifiersIncluded":true,"identifierContentsInspected":false,"sourcePixelsIncluded":false,"maskBytesIncluded":false,"localPathFieldsIncluded":false,"runtimeIdFieldsIncluded":false,"promptFieldsIncluded":false,"providerOutputFieldsIncluded":false,"credentialFieldsIncluded":false,"hiddenReasoningFieldsIncluded":false,"secureRedactionClaimed":false,"recoveryResistanceVerified":false},
  "target": {"projectId":${string(target.projectId)},"documentRefId":${string(target.documentRefId)},"targetLayer":"materialized-source-raster-v1"},
  "source": ${sourceText},
  "mask": {"kind":"alpha8-row-major-v1","width":${mask.width},"height":${mask.height},"byteLength":${mask.byteLength},"sha256":${string(mask.sha256)},"bounds":${bounds(mask.bounds)},"selectedPixelCount":${mask.selectedPixelCount},"coverage":${mask.coverage}},
  "treatment": {"kind":"regional-gaussian-blur-v1","stdDevXSourcePx":8,"stdDevYSourcePx":8,"kernel":"gegl-fir-normalized-v1","edgeMode":"clamp","colorSpace":"linear-srgb","alphaMode":"premultiplied","maskBlend":"document-alpha8-source-center-premultiplied-v1","privacyClass":"cosmetic-only-not-redaction"},
  "operation": {"fingerprint":${string(operation.fingerprint)},"output":"new-png","requiresHumanReview":true},
  "approval": {"kind":"spatial-treatment-human-approval","version":3,"operationFingerprint":${string(approval.operationFingerprint)},"targetFingerprint":${string(approval.targetFingerprint)},"sourceFingerprint":${string(approval.sourceFingerprint)},"maskFingerprint":${string(approval.maskFingerprint)},"reviewedResultDigest":${string(approval.reviewedResultDigest)},"approvedAt":${string(approval.approvedAt)}},
  "execution": {"kind":"spatial-treatment-execution-receipt","version":3,"operationFingerprint":${string(execution.operationFingerprint)},"targetFingerprint":${string(execution.targetFingerprint)},"sourceFingerprint":${string(execution.sourceFingerprint)},"maskFingerprint":${string(execution.maskFingerprint)},"revisionBefore":${execution.revisionBefore},"revisionAfter":${execution.revisionAfter},"executionBounds":${bounds(execution.executionBounds)},"outputDigest":${string(execution.outputDigest)},"executedAt":${string(execution.executedAt)},"evidence":{"renderPrecision":${string(execution.evidence.renderPrecision)},"outputEncoding":"png-srgb8","unselectedSrgb8Verified":true,"verificationBasis":"pre-post-full-resolution-composite-png-decoded-rgba8-v1"}}
}`;
}
function freeze<T>(value: T): T { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value as Record<string, unknown>)) freeze(child); } return value; }
function asyncResult<T extends object>(value: T): T { return freeze(Object.assign(Object.create(null) as T, value)); }
/** The legacy fourth argument is deliberately ignored, never read or serialized. */
export async function createSpatialTreatmentReceiptExportV3(operationValue: unknown, approvalValue: unknown, executionValue: unknown, _ignoredLegacyDisplayTitle?: unknown): Promise<SpatialTreatmentReceiptExportV3> {
  const operation = parseSpatialTreatmentOperationV3(operationValue); const approvalSnapshot = parseSpatialTreatmentApprovalV3(approvalValue); const executionSnapshot = parseSpatialTreatmentExecutionReceiptV3(executionValue);
  const approval = await verifySpatialTreatmentApprovalV3(approvalSnapshot, operation); const execution = await verifySpatialTreatmentExecutionReceiptV3(executionSnapshot, operation, approval);
  const receipt = freeze({ kind: 'spatial-treatment-local-receipt-export', version: 3, disclosures: { scope: 'local-human-approved-regional-gaussian-blur', durableIdentifiersIncluded: true, identifierContentsInspected: false, sourcePixelsIncluded: false, maskBytesIncluded: false, localPathFieldsIncluded: false, runtimeIdFieldsIncluded: false, promptFieldsIncluded: false, providerOutputFieldsIncluded: false, credentialFieldsIncluded: false, hiddenReasoningFieldsIncluded: false, secureRedactionClaimed: false, recoveryResistanceVerified: false }, target: operation.target, source: operation.source, mask: operation.mask, treatment: operation.treatment, operation: { fingerprint: approval.operationFingerprint, output: operation.output, requiresHumanReview: operation.requiresHumanReview }, approval, execution: { kind: execution.kind, version: execution.version, operationFingerprint: execution.operationFingerprint, targetFingerprint: execution.targetFingerprint, sourceFingerprint: execution.sourceFingerprint, maskFingerprint: execution.maskFingerprint, revisionBefore: execution.revisionBefore, revisionAfter: execution.revisionAfter, executionBounds: execution.executionBounds, outputDigest: execution.outputDigest, executedAt: execution.executedAt, evidence: execution.evidence } });
  return asyncResult({ kind: 'spatial-treatment-receipt-export', version: 3, filename: 'regional-blur.spatial-treatment-receipt.json', mimeType: 'application/json', text: `${encode(receipt)}\n`, receipt });
}
