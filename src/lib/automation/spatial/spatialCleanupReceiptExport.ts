/**
 * A portable, local-only audit record for one approved spatial cleanup. This
 * deliberately exports bindings and small descriptors, never image content or
 * local file-system capabilities.
 */
import {
  parseSpatialCleanupApprovalV1,
  parseSpatialCleanupExecutionReceiptV1,
  parseSpatialCleanupOperationV1,
  verifySpatialCleanupApprovalV1,
  verifySpatialCleanupExecutionReceiptV1,
  verifySpatialCleanupOperationV1,
  type SpatialCleanupApprovalV1,
  type SpatialCleanupExecutionReceiptV1,
  type SpatialCleanupOperationV1,
} from './spatialCleanup';

const MAX_TITLE_PREFIX_UTF16_UNITS = 512;
const MAX_TARGET_DISPLAY_TITLE_CODE_POINTS = 120;
const UNSAFE_TITLE_CHARACTER = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const WINDOWS_DEVICE_STEM = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu;
const RECEIPT_FILE_SUFFIX = '.spatial-cleanup-receipt.json';

export interface SpatialCleanupReceiptExportV1 {
  readonly kind: 'spatial-cleanup-receipt-export';
  readonly version: 1;
  readonly filename: string;
  readonly mimeType: 'application/json';
  readonly text: string;
  readonly receipt: Readonly<Record<string, unknown>>;
}

/**
 * “V1” identifies the stable wire/schema version, not an Object.prototype
 * instance contract. This async export is a frozen null-prototype record;
 * consumers must use Object.hasOwn, fields, spreads, or serialization—not
 * instance methods or instanceof.
 */

function fail(message: string): never { throw new Error(`Invalid spatial cleanup receipt export: ${message}`); }

/** Reads at most the allowed UTF-16 units while never returning a split surrogate. */
function wellFormedBoundedPrefix(value: string): string {
  let position = 0;
  let result = '';
  while (position < value.length && position < MAX_TITLE_PREFIX_UTF16_UNITS) {
    const unit = value.charCodeAt(position);
    const isHigh = unit >= 0xd800 && unit <= 0xdbff;
    const isLow = unit >= 0xdc00 && unit <= 0xdfff;
    if (isHigh) {
      const next = value.charCodeAt(position + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        if (position + 2 > MAX_TITLE_PREFIX_UTF16_UNITS) break;
        result += value.slice(position, position + 2);
        position += 2;
        continue;
      }
      result += '\ufffd';
    } else if (isLow) {
      result += '\ufffd';
    } else {
      result += value[position]!;
    }
    position += 1;
  }
  return result;
}

function parseTargetDisplayTitle(value: unknown): string {
  if (typeof value !== 'string') fail('target display title');
  // Bound before normalization: a Library title is display data, never authority.
  const normalized = wellFormedBoundedPrefix(value)
    .normalize('NFKC')
    .replace(UNSAFE_TITLE_CHARACTER, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return Array.from(normalized).slice(0, MAX_TARGET_DISPLAY_TITLE_CODE_POINTS).join('').trim() || 'Selected target';
}

function filenameFor(title: string): string {
  const stem = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[^A-Za-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .toLowerCase()
    .slice(0, 80) || 'spatial-cleanup';
  return `${WINDOWS_DEVICE_STEM.test(stem) ? `spatial-cleanup-${stem}` : stem}${RECEIPT_FILE_SUFFIX}`;
}

function encodeString(value: string): string { return JSON.stringify(value); }

/** Builds fixed-key JSON without consulting Object.prototype.toJSON. */
function encodeReceipt(receipt: Readonly<Record<string, unknown>>): string {
  const target = receipt.target as SpatialCleanupOperationV1['target'] & { displayTitle: string };
  const source = receipt.source as SpatialCleanupOperationV1['source'];
  const mask = receipt.mask as SpatialCleanupOperationV1['mask'];
  const operation = receipt.operation as { fingerprint: string; action: string; output: string; requiresHumanReview: boolean };
  const approval = receipt.approval as SpatialCleanupApprovalV1;
  const execution = receipt.execution as Omit<SpatialCleanupExecutionReceiptV1, 'runtimeDocumentId' | 'runtimeLayerId'>;
  const bounds = (value: { left: number; top: number; right: number; bottom: number }) => `{"left":${value.left},"top":${value.top},"right":${value.right},"bottom":${value.bottom}}`;
  const sourceText = source.kind === 'handle'
    ? `{"kind":"handle","witness":{"kind":${encodeString(source.witness.kind)},"byteLength":${source.witness.byteLength},"lastModified":${source.witness.lastModified},"sha256":${encodeString(source.witness.sha256)}}}`
    : `{"kind":"snapshot-content-v1","tileDocumentId":${encodeString(source.tileDocumentId)},"sha256":${encodeString(source.sha256)}}`;
  return `{
  "kind": "spatial-cleanup-local-receipt-export",
  "version": 1,
  "disclosures": {
    "scope": "local-human-approved-spatial-cleanup",
    "sourcePixelsIncluded": false,
    "maskBytesIncluded": false,
    "localPathsIncluded": false,
    "promptsIncluded": false,
    "providerOutputIncluded": false,
    "credentialsIncluded": false,
    "hiddenReasoningIncluded": false
  },
  "target": {"displayTitle": ${encodeString(target.displayTitle)}, "projectId": ${encodeString(target.projectId)}, "documentRefId": ${encodeString(target.documentRefId)}, "targetLayer": "materialized-source-raster-v1"},
  "source": ${sourceText},
  "mask": {"kind": "alpha8-row-major-v1", "width": ${mask.width}, "height": ${mask.height}, "byteLength": ${mask.byteLength}, "sha256": ${encodeString(mask.sha256)}, "bounds": ${bounds(mask.bounds)}, "selectedPixelCount": ${mask.selectedPixelCount}, "coverage": ${mask.coverage}},
  "operation": {"fingerprint": ${encodeString(operation.fingerprint)}, "action": "content-aware-fill", "output": "new-png", "requiresHumanReview": true},
  "approval": {"kind": "spatial-cleanup-human-approval", "version": 1, "operationFingerprint": ${encodeString(approval.operationFingerprint)}, "targetFingerprint": ${encodeString(approval.targetFingerprint)}, "sourceFingerprint": ${encodeString(approval.sourceFingerprint)}, "maskFingerprint": ${encodeString(approval.maskFingerprint)}, "reviewedResultDigest": ${encodeString(approval.reviewedResultDigest)}, "approvedAt": ${encodeString(approval.approvedAt)}},
  "execution": {"kind": "spatial-cleanup-execution-receipt", "version": 1, "operationFingerprint": ${encodeString(execution.operationFingerprint)}, "targetFingerprint": ${encodeString(execution.targetFingerprint)}, "sourceFingerprint": ${encodeString(execution.sourceFingerprint)}, "maskFingerprint": ${encodeString(execution.maskFingerprint)}, "revisionBefore": ${execution.revisionBefore}, "revisionAfter": ${execution.revisionAfter}, "executionBounds": ${bounds(execution.executionBounds)}, "outputDigest": ${encodeString(execution.outputDigest)}, "executedAt": ${encodeString(execution.executedAt)}}
}`;
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) freeze(child);
  }
  return value;
}

/** Keeps the async export result outside Object.prototype thenable lookup. */
function asyncExportResult<T extends object>(value: T): T {
  const result = Object.assign(Object.create(null) as object, value) as T;
  return freeze(result);
}

/**
 * Verifies all authority bindings before producing a deterministic JSON export.
 * The positional API intentionally has no caller-controlled wrapper object, so
 * no property getter can be invoked by this boundary.
 */
export async function createSpatialCleanupReceiptExportV1(
  operationValue: unknown,
  approvalValue: unknown,
  executionReceiptValue: unknown,
  targetDisplayTitleValue: unknown,
): Promise<SpatialCleanupReceiptExportV1> {
  const targetDisplayTitle = parseTargetDisplayTitle(targetDisplayTitleValue);
  // Snapshot every caller-controlled graph before the first await.
  const operation = parseSpatialCleanupOperationV1(operationValue);
  const approvalSnapshot = parseSpatialCleanupApprovalV1(approvalValue);
  const executionSnapshot = parseSpatialCleanupExecutionReceiptV1(executionReceiptValue);
  await verifySpatialCleanupOperationV1(operation);
  const approval = await verifySpatialCleanupApprovalV1(approvalSnapshot, operation);
  const execution = await verifySpatialCleanupExecutionReceiptV1(executionSnapshot, operation, approval);

  const receipt = freeze({
    kind: 'spatial-cleanup-local-receipt-export',
    version: 1,
    disclosures: {
      scope: 'local-human-approved-spatial-cleanup',
      sourcePixelsIncluded: false,
      maskBytesIncluded: false,
      localPathsIncluded: false,
      promptsIncluded: false,
      providerOutputIncluded: false,
      credentialsIncluded: false,
      hiddenReasoningIncluded: false,
    },
    target: { displayTitle: targetDisplayTitle, ...operation.target },
    source: operation.source,
    mask: operation.mask,
    operation: {
      fingerprint: approval.operationFingerprint,
      action: operation.action,
      output: operation.output,
      requiresHumanReview: operation.requiresHumanReview,
    },
    approval: {
      kind: approval.kind,
      version: approval.version,
      operationFingerprint: approval.operationFingerprint,
      targetFingerprint: approval.targetFingerprint,
      sourceFingerprint: approval.sourceFingerprint,
      maskFingerprint: approval.maskFingerprint,
      reviewedResultDigest: approval.reviewedResultDigest,
      approvedAt: approval.approvedAt,
    },
    execution: {
      kind: execution.kind,
      version: execution.version,
      operationFingerprint: execution.operationFingerprint,
      targetFingerprint: execution.targetFingerprint,
      sourceFingerprint: execution.sourceFingerprint,
      maskFingerprint: execution.maskFingerprint,
      revisionBefore: execution.revisionBefore,
      revisionAfter: execution.revisionAfter,
      executionBounds: execution.executionBounds,
      outputDigest: execution.outputDigest,
      executedAt: execution.executedAt,
    },
  });
  const text = `${encodeReceipt(receipt)}\n`;
  return asyncExportResult({ kind: 'spatial-cleanup-receipt-export', version: 1, filename: filenameFor(targetDisplayTitle), mimeType: 'application/json', text, receipt });
}
