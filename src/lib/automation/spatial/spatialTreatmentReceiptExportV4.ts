import { canonicalSpatialTreatmentV4Json, parseSpatialTreatmentApprovalV4, parseSpatialTreatmentExecutionReceiptV4, parseSpatialTreatmentOperationV4, fingerprintSpatialTreatmentV4 } from './spatialTreatmentV4';
function dto<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  const result = Object.create(null) as Record<string, unknown>;
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) if ('value' in descriptor) result[key] = dto(descriptor.value);
  return Object.freeze(result) as T;
}
/** Pixel-free V4 export. It intentionally carries derived semantics, never mask bytes. */
export async function createSpatialTreatmentReceiptExportV4(operationValue: unknown, approvalValue: unknown, executionValue: unknown): Promise<{ readonly kind: 'spatial-treatment-receipt-export'; readonly version: 4; readonly filename: 'regional-blur-background.spatial-treatment-receipt.json'; readonly mimeType: 'application/json'; readonly text: string; readonly receipt: Readonly<Record<string, unknown>> }> {
  const operation = parseSpatialTreatmentOperationV4(operationValue);
  const approval = parseSpatialTreatmentApprovalV4(approvalValue);
  const execution = parseSpatialTreatmentExecutionReceiptV4(executionValue);
  const fingerprint = await fingerprintSpatialTreatmentV4(operation);
  if (approval.operationFingerprint !== fingerprint || execution.operationFingerprint !== fingerprint || execution.outputDigest !== approval.reviewedResultDigest || execution.verificationBasis !== operation.segmentation.verificationBasis) throw new Error('Invalid spatial treatment V4 receipt export binding');
  const receipt = dto({ kind: 'spatial-treatment-local-receipt-export', version: 4, disclosures: { sourcePixelsIncluded: false, maskBytesIncluded: false, secureRedactionClaimed: false }, segmentation: operation.segmentation, operation: { target: operation.target, source: operation.source, mask: operation.mask, treatment: operation.treatment, output: operation.output, requiresHumanReview: true }, approval, execution });
  return dto({ kind: 'spatial-treatment-receipt-export', version: 4, filename: 'regional-blur-background.spatial-treatment-receipt.json', mimeType: 'application/json', text: `${canonicalSpatialTreatmentV4Json(receipt)}\n`, receipt });
}
