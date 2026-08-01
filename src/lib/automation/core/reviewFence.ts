import { AUTOMATION_CORE_BUDGETS } from './budgets';
import { canonicalStableJson } from './canonicalJson';
import { sha256Text, type Sha256Hex } from './digest';
import { readExactDataRecord } from './exactData';

/**
 * A review fence is correlation evidence shown to a human review surface.
 * It is deliberately not a capability, token, command, or execution grant.
 * Parsing or hashing a fence must never authorize an automation action.
 */
export const AUTOMATION_REVIEW_FENCE_V1 = 'automation-review-fence-v1' as const;

export type AutomationReviewFenceKindV1 = 'document' | 'mask' | 'candidate-set' | 'prepared-export';

export interface AutomationDocumentReviewDescriptorV1 {
  readonly kind: 'document';
  readonly documentId: string;
  readonly revision: number;
  readonly documentDigest: Sha256Hex;
}

export interface AutomationMaskReviewDescriptorV1 {
  readonly kind: 'mask';
  readonly documentId: string;
  readonly revision: number;
  readonly maskDigest: Sha256Hex;
  readonly width: number;
  readonly height: number;
}

export interface AutomationCandidateSetReviewDescriptorV1 {
  readonly kind: 'candidate-set';
  readonly documentId: string;
  readonly revision: number;
  readonly candidateSetDigest: Sha256Hex;
  readonly candidateCount: number;
}

export interface AutomationPreparedExportReviewDescriptorV1 {
  readonly kind: 'prepared-export';
  readonly documentId: string;
  readonly revision: number;
  readonly preparedExportDigest: Sha256Hex;
  readonly exportCount: number;
}

export type AutomationReviewFenceDescriptorV1 =
  | AutomationDocumentReviewDescriptorV1
  | AutomationMaskReviewDescriptorV1
  | AutomationCandidateSetReviewDescriptorV1
  | AutomationPreparedExportReviewDescriptorV1;

export interface AutomationReviewFenceV1 {
  readonly version: typeof AUTOMATION_REVIEW_FENCE_V1;
  /** Correlates a presentation-only review to one caller-chosen run label. */
  readonly runId: string;
  readonly descriptor: AutomationReviewFenceDescriptorV1;
  /** SHA-256 of the canonical, fixed-shape public fence payload. */
  readonly digest: Sha256Hex;
}

const MAX_ID_LENGTH = 160;
const MAX_DIMENSION = 131_072;
const MAX_REVISION = 2 ** 31 - 1;
const MAX_CANDIDATES = 64;
const MAX_EXPORTS = 32;
const SHA256_HEX = /^[a-f0-9]{64}$/u;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u;

function stringId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH && SAFE_ID.test(value) ? value : null;
}

function revision(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_REVISION ? value : null;
}

function boundedPositiveInteger(value: unknown, maximum: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= maximum ? value : null;
}

function digest(value: unknown): Sha256Hex | null {
  return typeof value === 'string' && SHA256_HEX.test(value) ? value : null;
}

function parseDescriptor(value: unknown): AutomationReviewFenceDescriptorV1 | null {
  const base = readExactDataRecord(value, {
    required: ['kind', 'documentId', 'revision'],
    optional: ['documentDigest', 'maskDigest', 'width', 'height', 'candidateSetDigest', 'candidateCount', 'preparedExportDigest', 'exportCount'],
  });
  if (!base || typeof base.kind !== 'string') return null;
  const documentId = stringId(base.documentId);
  const documentRevision = revision(base.revision);
  if (!documentId || documentRevision === null) return null;
  if (base.kind === 'document') {
    const record = readExactDataRecord(value, { required: ['kind', 'documentId', 'revision', 'documentDigest'] });
    const documentDigest = record ? digest(record.documentDigest) : null;
    return documentDigest ? Object.freeze({ kind: 'document', documentId, revision: documentRevision, documentDigest }) : null;
  }
  if (base.kind === 'mask') {
    const record = readExactDataRecord(value, { required: ['kind', 'documentId', 'revision', 'maskDigest', 'width', 'height'] });
    const maskDigest = record ? digest(record.maskDigest) : null;
    const width = record ? boundedPositiveInteger(record.width, MAX_DIMENSION) : null;
    const height = record ? boundedPositiveInteger(record.height, MAX_DIMENSION) : null;
    return maskDigest && width !== null && height !== null ? Object.freeze({ kind: 'mask', documentId, revision: documentRevision, maskDigest, width, height }) : null;
  }
  if (base.kind === 'candidate-set') {
    const record = readExactDataRecord(value, { required: ['kind', 'documentId', 'revision', 'candidateSetDigest', 'candidateCount'] });
    const candidateSetDigest = record ? digest(record.candidateSetDigest) : null;
    const candidateCount = record ? boundedPositiveInteger(record.candidateCount, MAX_CANDIDATES) : null;
    return candidateSetDigest && candidateCount !== null ? Object.freeze({ kind: 'candidate-set', documentId, revision: documentRevision, candidateSetDigest, candidateCount }) : null;
  }
  if (base.kind === 'prepared-export') {
    const record = readExactDataRecord(value, { required: ['kind', 'documentId', 'revision', 'preparedExportDigest', 'exportCount'] });
    const preparedExportDigest = record ? digest(record.preparedExportDigest) : null;
    const exportCount = record ? boundedPositiveInteger(record.exportCount, MAX_EXPORTS) : null;
    return preparedExportDigest && exportCount !== null ? Object.freeze({ kind: 'prepared-export', documentId, revision: documentRevision, preparedExportDigest, exportCount }) : null;
  }
  return null;
}

export function parseAutomationReviewFenceDescriptorV1(value: unknown): AutomationReviewFenceDescriptorV1 | null {
  try { return parseDescriptor(value); } catch { return null; }
}

/** Returns the canonical payload used by every V1 fence digest. */
export function canonicalAutomationReviewFencePayloadV1(runId: string, descriptor: AutomationReviewFenceDescriptorV1): string {
  const parsedRunId = stringId(runId);
  const parsedDescriptor = parseDescriptor(descriptor);
  if (!parsedRunId || !parsedDescriptor) throw new TypeError('Invalid AutomationReviewFenceV1 payload.');
  return canonicalStableJson(
    { descriptor: parsedDescriptor, runId: parsedRunId, version: AUTOMATION_REVIEW_FENCE_V1 },
    AUTOMATION_CORE_BUDGETS.parser,
  );
}

export async function createAutomationReviewFenceV1(
  runId: string,
  descriptor: AutomationReviewFenceDescriptorV1,
): Promise<AutomationReviewFenceV1> {
  const canonical = canonicalAutomationReviewFencePayloadV1(runId, descriptor);
  const parsedDescriptor = parseDescriptor(descriptor);
  // canonicalAutomationReviewFencePayloadV1 has already rejected this case.
  if (!parsedDescriptor) throw new TypeError('Invalid AutomationReviewFenceV1 descriptor.');
  return Object.freeze({
    version: AUTOMATION_REVIEW_FENCE_V1,
    runId,
    descriptor: parsedDescriptor,
    digest: await sha256Text(canonical, { domain: AUTOMATION_REVIEW_FENCE_V1 }),
  });
}

/** Strictly parses untrusted persisted/display data; verification is separate and non-authorizing. */
export function parseAutomationReviewFenceV1(value: unknown): AutomationReviewFenceV1 | null {
  try {
    const record = readExactDataRecord(value, { required: ['version', 'runId', 'descriptor', 'digest'] });
    if (!record || record.version !== AUTOMATION_REVIEW_FENCE_V1) return null;
    const runId = stringId(record.runId);
    const descriptor = parseDescriptor(record.descriptor);
    const fenceDigest = digest(record.digest);
    return runId && descriptor && fenceDigest
      ? Object.freeze({ version: AUTOMATION_REVIEW_FENCE_V1, runId, descriptor, digest: fenceDigest })
      : null;
  } catch { return null; }
}

/** Checks integrity only. A matching fence remains correlation metadata, never execution authority. */
export async function verifyAutomationReviewFenceV1(value: unknown): Promise<AutomationReviewFenceV1 | null> {
  const fence = parseAutomationReviewFenceV1(value);
  if (!fence) return null;
  const expected = await sha256Text(
    canonicalAutomationReviewFencePayloadV1(fence.runId, fence.descriptor),
    { domain: AUTOMATION_REVIEW_FENCE_V1 },
  );
  return expected === fence.digest ? fence : null;
}
