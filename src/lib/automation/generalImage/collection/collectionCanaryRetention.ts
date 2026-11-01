/**
 * Written canary retention. Delivery proves the external file, while the source,
 * accepted PNG and support remain quota-counted until verified Continue is
 * persisted. Release runs inside the parent receipt transaction, so the item
 * revision changes atomically with its continuation evidence. See ADR 0094.
 */
import { retainedCollectionReviewSpool } from './collectionReviewRetention';
import { isIssuedGeneralImageCollectionReceipt } from './collectionProtocol';
import { readCollectionSpool, type StoredCollectionItem, type StoredCollectionSpool } from './collectionStoredRecords';
import type { CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionReceipt } from './collectionTypes';

export interface CollectionWrittenCanaryRelease {
  readonly items: readonly StoredCollectionItem[];
  readonly deleteSpool: readonly string[];
  readonly spool?: readonly StoredCollectionSpool[];
}
const NO_RELEASE: CollectionWrittenCanaryRelease = Object.freeze({ items: Object.freeze([]), deleteSpool: Object.freeze([]) });

export function shouldRetainUncontinuedCanary(state: CollectionStoreState, item: StoredCollectionItem): boolean {
  const parent = state.header.parentReceipt;
  return parent !== null && parent.canaryMemberId === item.memberId && parent.continued !== true;
}

/** The caller supplies current transaction state after its receipt, lifecycle, lease and expected-header-revision checks. */
export function releaseWrittenCanaryAfterContinue(state: CollectionStoreState, nextParent: GeneralImageCollectionReceipt): CollectionWrittenCanaryRelease {
  if (nextParent.continued !== true) return NO_RELEASE;
  const { header } = state;
  const previous = header.parentReceipt;
  if (!isIssuedGeneralImageCollectionReceipt(nextParent) || !previous || nextParent.collectionId !== header.fence.collectionId
    || nextParent.collectionId !== header.manifest.collectionId || nextParent.manifestDigest !== header.manifestDigest
    || nextParent.ledgerId !== previous.ledgerId || nextParent.executionEpoch < previous.executionEpoch
    || nextParent.executionEpoch === previous.executionEpoch && nextParent.admissionId !== previous.admissionId
    || nextParent.ledgerRevision < header.ledgerRevision || nextParent.canaryMemberId === null || nextParent.canaryMemberId !== previous.canaryMemberId) {
    throw new Error('collection-canary-continuation-stale');
  }
  const item = state.items.find(item => item.memberId === nextParent.canaryMemberId);
  if (!item || item.deliveryState !== 'written') return NO_RELEASE;
  const terminal = item.terminal;
  const result = terminal?.result;
  const member = header.manifest.members[item.index];
  const intent = item.deliveryIntent;
  if (item.executionState !== 'ready' || item.active || !terminal || terminal.outcome !== 'ready' || terminal.dispatch !== 'dispatched' || !terminal.conclusive
    || !result || member?.kind !== 'image' || member.memberId !== item.memberId || !Number.isSafeInteger(item.revision) || item.revision < 1 || item.revision >= Number.MAX_SAFE_INTEGER
    || terminal.ledgerId !== nextParent.ledgerId || terminal.ledgerRevision > nextParent.ledgerRevision || terminal.taskId !== item.taskId
    || terminal.collectionBinding.collectionId !== header.fence.collectionId || terminal.collectionBinding.manifestDigest !== header.manifestDigest
    || terminal.collectionBinding.memberId !== item.memberId || terminal.collectionBinding.attemptId !== item.attemptId
    || terminal.collectionBinding.executionEpoch > nextParent.executionEpoch
    || terminal.collectionBinding.executionEpoch === nextParent.executionEpoch && terminal.collectionBinding.admissionId !== nextParent.admissionId
    || result.collectionId !== header.fence.collectionId || result.manifestDigest !== header.manifestDigest || result.memberId !== item.memberId
    || result.attemptId !== item.attemptId || result.executionEpoch !== terminal.collectionBinding.executionEpoch
    || result.sourceOriginalSha256 !== member.source.originalSha256 || result.sourcePixelDigest !== member.source.sourcePixelDigest
    || result.methodContentDigest !== header.manifest.method.contentDigest || result.invocationDigest !== member.invocationDigest
    || !intent || intent.collectionId !== result.collectionId || intent.memberId !== item.memberId || intent.attemptId !== result.attemptId
    || intent.candidatePngDigest !== result.candidatePngDigest) throw new Error('collection-canary-retained-identity-invalid');
  const spool = readCollectionSpool(state.rows, header, item.memberId);
  if (spool.resultPng && spool.resultPng.size !== intent.pngBytes) throw new Error('collection-canary-retained-identity-invalid');
  if ([spool.sourcePng, spool.resultPng, spool.overlayPng].every(blob => blob === null)) return NO_RELEASE;
  const review = retainedCollectionReviewSpool(header, item, spool);
  return { items: [{ ...item, revision: item.revision + 1, reservedBytes: 0, sourcePngDigest: null, previewPngDigest: review ? item.previewPngDigest : null, overlayPngDigest: null }],
    ...(review ? { spool: [review], deleteSpool: [] } : { deleteSpool: [spool.id] }) };
}
