import { idbRequestResult } from '@/lib/automation/core/idb';

import {
  decodeAutomationJobItem,
  decodeAutomationJobRecord,
  type AutomationJobAttachmentMeta,
  type AutomationJobItemStatus,
} from './types';

export type AutomationJobTargetEvidence = 'matched' | 'missing' | 'corrupt' | 'mismatched';

/** Compact facts from one captured plan target; unavailable evidence has no inferred outcome. */
export interface AutomationJobTargetResult {
  readonly ordinal: number;
  readonly name: string;
  readonly evidence: AutomationJobTargetEvidence;
  readonly status: AutomationJobItemStatus | null;
  readonly needsCheck?: true;
  readonly downloadRequestCount: number | null;
  readonly reason: string | null;
  /** `tileDocumentId` of the copy that the project got. */
  readonly savedAs?: string;
}

export interface AutomationJobTargetResultsSnapshot {
  readonly jobId: string;
  readonly updatedAt: number;
  readonly rows: readonly AutomationJobTargetResult[];
}

export type AutomationJobTargetResultsReadResult =
  | { readonly status: 'available'; readonly snapshot: AutomationJobTargetResultsSnapshot }
  | { readonly status: 'missing' | 'corrupt-job' | 'unsupported' };

const MAX_TARGETS = 10_000;
const MAX_NAME_LENGTH = 256;
const MAX_REASON_LENGTH = 1_000;

function compactText(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}

function requireCurrentRead(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('Target results read retired.', 'AbortError');
}

function projectTargetResult(
  jobId: string,
  ordinal: number,
  attachment: AutomationJobAttachmentMeta,
  raw: unknown,
): AutomationJobTargetResult {
  const item = raw === undefined ? null : decodeAutomationJobItem(raw);
  const evidence: AutomationJobTargetEvidence = raw === undefined ? 'missing'
    : item === null ? 'corrupt'
      : attachment.kind !== 'project-document'
        || item.jobId !== jobId || item.ordinal !== ordinal
        || item.attachmentId !== attachment.id || item.documentRefId !== attachment.documentRefId
        ? 'mismatched' : 'matched';
  return Object.freeze({
    ordinal,
    name: compactText(attachment.name, MAX_NAME_LENGTH),
    evidence,
    status: evidence === 'matched' ? item!.status : null,
    ...(evidence === 'matched' && item!.needsCheck ? { needsCheck: true as const } : {}),
    ...(evidence === 'matched' && item!.projectResult ? { savedAs: item!.projectResult.tileDocumentId } : {}),
    downloadRequestCount: evidence === 'matched' ? item!.exportCount : null,
    reason: evidence === 'matched' && item!.skipReason !== null
      ? compactText(item!.skipReason, MAX_REASON_LENGTH) : null,
  });
}

/**
 * Reads exact compound item keys inside the caller's jobs/items readonly transaction.
 * Only compact projections escape; recipes and item receipts stay within the read.
 */
export async function readAutomationJobTargetResultsSnapshot(
  jobId: string,
  jobs: IDBObjectStore,
  items: IDBObjectStore,
  signal?: AbortSignal,
): Promise<AutomationJobTargetResultsReadResult> {
  requireCurrentRead(signal);
  const raw: unknown = await idbRequestResult(jobs.get(jobId), 'Target results job read failed.');
  requireCurrentRead(signal);
  if (raw === undefined) return { status: 'missing' };
  const job = decodeAutomationJobRecord(raw);
  if (!job || job.id !== jobId) return { status: 'corrupt-job' };
  if (job.plan.kind !== 'project-batch-v1' && job.plan.kind !== 'project-look-rollout-v1' && job.plan.kind !== 'creative-series-adaptation-v1') return { status: 'unsupported' };
  const attachments = job.plan.attachments;
  if (attachments.length > MAX_TARGETS
    || (job.batchSummary && job.batchSummary.total !== attachments.length)) return { status: 'corrupt-job' };
  const rows = new Array<AutomationJobTargetResult>(attachments.length);
  // Each success handler queues the next exact key while the transaction is
  // active, retaining one native request and no array of full item records.
  await new Promise<void>((resolve, reject) => {
    let nextOrdinal = 0;
    const readNext = () => {
      requireCurrentRead(signal);
      if (nextOrdinal === attachments.length) { resolve(); return; }
      const ordinal = nextOrdinal;
      nextOrdinal += 1;
      const attachment = attachments[ordinal]!;
      const request = items.get([jobId, ordinal]);
      request.onerror = () => reject(request.error ?? new Error('Target ledger read failed.'));
      request.onsuccess = () => {
        try {
          requireCurrentRead(signal);
          rows[ordinal] = projectTargetResult(jobId, ordinal, attachment, request.result as unknown);
          request.onsuccess = null;
          request.onerror = null;
          readNext();
        } catch (error) { reject(error); }
      };
    };
    readNext();
  });
  return Object.freeze({ status: 'available', snapshot: Object.freeze({
    jobId, updatedAt: job.updatedAt, rows: Object.freeze(rows),
  }) });
}
