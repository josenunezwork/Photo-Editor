/** Portable V2 receipt with a deliberately fixed, pixel-free JSON shape. */
import {
  parseSpatialTreatmentApprovalV2, parseSpatialTreatmentExecutionReceiptV2, parseSpatialTreatmentOperationV2,
  verifySpatialTreatmentApprovalV2, verifySpatialTreatmentExecutionReceiptV2, type SpatialTreatmentApprovalV2,
  type SpatialTreatmentExecutionReceiptV2, type SpatialTreatmentOperationV2,
} from './spatialTreatment';

export interface SpatialTreatmentReceiptExportV2 { readonly kind: 'spatial-treatment-receipt-export'; readonly version: 2; readonly filename: string; readonly mimeType: 'application/json'; readonly text: string; readonly receipt: Readonly<Record<string, unknown>>; }
const fail = (message: string): never => { throw new Error(`Invalid spatial treatment receipt export: ${message}`); };
const unsafe = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** Bounds UTF-16 input without preserving an unpaired surrogate. */
function wellFormedBoundedPrefix(value: string): string {
  let index = 0;
  let result = '';
  while (index < value.length && index < 512) {
    const unit = value.charCodeAt(index);
    const high = unit >= 0xd800 && unit <= 0xdbff;
    const low = unit >= 0xdc00 && unit <= 0xdfff;
    if (high) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        if (index + 2 > 512) break;
        result += value.slice(index, index + 2); index += 2; continue;
      }
      result += '\ufffd';
    } else if (low) result += '\ufffd';
    else result += value[index]!;
    index += 1;
  }
  return result;
}
function title(value: unknown): string {
  if (typeof value !== 'string') fail('target display title');
  const text = value as string;
  const normalized = wellFormedBoundedPrefix(text).normalize('NFKC').replace(unsafe, ' ').replace(/\s+/gu, ' ').trim();
  return Array.from(normalized).slice(0, 120).join('').trim() || 'Selected target';
}
function filenameFor(displayTitle: string): string {
  const stem = displayTitle.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').replace(/[^A-Za-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').toLowerCase().slice(0, 80) || 'spatial-treatment';
  const safe = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu.test(stem) ? `spatial-treatment-${stem}` : stem;
  return `${safe}.spatial-treatment-receipt.json`;
}
const string = (value: string): string => JSON.stringify(value);
function encode(receipt: Readonly<Record<string, unknown>>): string {
  const target = receipt.target as SpatialTreatmentOperationV2['target'] & { displayTitle: string };
  const source = receipt.source as SpatialTreatmentOperationV2['source']; const mask = receipt.mask as SpatialTreatmentOperationV2['mask'];
  const operation = receipt.operation as { fingerprint: string }; const approval = receipt.approval as SpatialTreatmentApprovalV2;
  const execution = receipt.execution as Omit<SpatialTreatmentExecutionReceiptV2, 'runtimeDocumentId' | 'runtimeLayerId'>;
  const bounds = (b: { left: number; top: number; right: number; bottom: number }) => `{"left":${b.left},"top":${b.top},"right":${b.right},"bottom":${b.bottom}}`;
  const sourceText = source.kind === 'handle' ? `{"kind":"handle","witness":{"kind":${string(source.witness.kind)},"byteLength":${source.witness.byteLength},"lastModified":${source.witness.lastModified},"sha256":${string(source.witness.sha256)}}}` : `{"kind":"snapshot-content-v1","tileDocumentId":${string(source.tileDocumentId)},"sha256":${string(source.sha256)}}`;
  return `{
  "kind": "spatial-treatment-local-receipt-export",
  "version": 2,
  "disclosures": {"scope":"local-human-approved-spatial-treatment","sourcePixelsIncluded":false,"maskBytesIncluded":false,"localPathsIncluded":false,"runtimeIdsIncluded":false,"promptsIncluded":false,"providerOutputIncluded":false,"credentialsIncluded":false,"hiddenReasoningIncluded":false},
  "target": {"displayTitle":${string(target.displayTitle)},"projectId":${string(target.projectId)},"documentRefId":${string(target.documentRefId)},"targetLayer":"materialized-source-raster-v1"},
  "source": ${sourceText},
  "mask": {"kind":"alpha8-row-major-v1","width":${mask.width},"height":${mask.height},"byteLength":${mask.byteLength},"sha256":${string(mask.sha256)},"bounds":${bounds(mask.bounds)},"selectedPixelCount":${mask.selectedPixelCount},"coverage":${mask.coverage}},
  "treatment": {"kind":"opaque-cover-v1","colorSrgb8":"#000000","alpha":255},
  "operation": {"fingerprint":${string(operation.fingerprint)},"output":"new-png","requiresHumanReview":true},
  "approval": {"kind":"spatial-treatment-human-approval","version":2,"operationFingerprint":${string(approval.operationFingerprint)},"targetFingerprint":${string(approval.targetFingerprint)},"sourceFingerprint":${string(approval.sourceFingerprint)},"maskFingerprint":${string(approval.maskFingerprint)},"reviewedResultDigest":${string(approval.reviewedResultDigest)},"approvedAt":${string(approval.approvedAt)}},
  "execution": {"kind":"spatial-treatment-execution-receipt","version":2,"operationFingerprint":${string(execution.operationFingerprint)},"targetFingerprint":${string(execution.targetFingerprint)},"sourceFingerprint":${string(execution.sourceFingerprint)},"maskFingerprint":${string(execution.maskFingerprint)},"revisionBefore":${execution.revisionBefore},"revisionAfter":${execution.revisionAfter},"executionBounds":${bounds(execution.executionBounds)},"outputDigest":${string(execution.outputDigest)},"executedAt":${string(execution.executedAt)}}
}`;
}
function freeze<T>(value: T): T { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value as Record<string, unknown>)) freeze(child); } return value; }
/** Async functions assimilate an inherited `then`; exports never inherit one. */
function asyncResult<T extends object>(value: T): T { return freeze(Object.assign(Object.create(null) as T, value)); }
/** Positional inputs prevent a wrapper getter from crossing this boundary. */
export async function createSpatialTreatmentReceiptExportV2(operationValue: unknown, approvalValue: unknown, executionValue: unknown, targetDisplayTitleValue: unknown): Promise<SpatialTreatmentReceiptExportV2> {
  const displayTitle = title(targetDisplayTitleValue);
  const operation = parseSpatialTreatmentOperationV2(operationValue); const approvalSnapshot = parseSpatialTreatmentApprovalV2(approvalValue); const executionSnapshot = parseSpatialTreatmentExecutionReceiptV2(executionValue);
  const approval = await verifySpatialTreatmentApprovalV2(approvalSnapshot, operation);
  const execution = await verifySpatialTreatmentExecutionReceiptV2(executionSnapshot, operation, approval);
  const receipt = freeze({ kind: 'spatial-treatment-local-receipt-export', version: 2, disclosures: { scope: 'local-human-approved-spatial-treatment', sourcePixelsIncluded: false, maskBytesIncluded: false, localPathsIncluded: false, runtimeIdsIncluded: false, promptsIncluded: false, providerOutputIncluded: false, credentialsIncluded: false, hiddenReasoningIncluded: false }, target: { displayTitle, ...operation.target }, source: operation.source, mask: operation.mask, treatment: operation.treatment, operation: { fingerprint: approval.operationFingerprint, output: operation.output, requiresHumanReview: operation.requiresHumanReview }, approval, execution: { kind: execution.kind, version: execution.version, operationFingerprint: execution.operationFingerprint, targetFingerprint: execution.targetFingerprint, sourceFingerprint: execution.sourceFingerprint, maskFingerprint: execution.maskFingerprint, revisionBefore: execution.revisionBefore, revisionAfter: execution.revisionAfter, executionBounds: execution.executionBounds, outputDigest: execution.outputDigest, executedAt: execution.executedAt } });
  return asyncResult({ kind: 'spatial-treatment-receipt-export', version: 2, filename: filenameFor(displayTitle), mimeType: 'application/json', text: `${encode(receipt)}\n`, receipt });
}
