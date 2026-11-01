import type { CollectionSourceDescriptor } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { sameCollectionUiContext } from './collectionCurrentness';

/** A coherent checked census excludes every attempted or unresolved member before matching replacement files. */
export async function readCollectionReattachmentCandidates(store: GeneralImageCollectionStorePort, snapshot: GeneralImageCollectionSnapshot, isCurrent: () => boolean): Promise<readonly CollectionSourceDescriptor[] | null> {
  if (!isCurrent()) return null;
  const before = await store.read(snapshot.fence.projectId, snapshot.fence.collectionId);
  if (!before || !isCurrent() || !sameCollectionUiContext(before, snapshot) || !Number.isSafeInteger(before.counts.total) || before.counts.total < 1 || before.counts.total > 500) return null;
  const eligible: CollectionSourceDescriptor[] = [];
  for (let offset = 0; offset < before.counts.total; offset += 25) {
    if (!isCurrent()) return null;
    const limit = Math.min(25, before.counts.total - offset);
    const page = await store.readPage({ fence: before.fence, offset, limit });
    if (!isCurrent() || page.length !== limit) return null;
    for (let index = 0; index < page.length; index += 1) {
      const item = page[index]!;
      const member = before.manifest.members[offset + index];
      if (!member || item.memberId !== member.memberId || item.member.index !== offset + index) return null;
      if (member.kind !== 'image' || item.member.kind !== 'image' || item.executionState !== 'unattempted'
        || item.reason === 'worker-ledger-not-authorized' || item.attemptId !== null || item.taskId !== null || item.deadlineAt !== null || item.result !== null) continue;
      const source = member.source; const checked = item.member.source;
      if (source.originalSha256 !== checked.originalSha256 || source.sourcePixelDigest !== checked.sourcePixelDigest
        || source.width !== checked.width || source.height !== checked.height || source.encodedBytes !== checked.encodedBytes || source.decodeRevision !== checked.decodeRevision) return null;
      eligible.push({ memberId: member.memberId, ordinal: member.index, sourceIdentity: source });
    }
  }
  const after = await store.read(snapshot.fence.projectId, snapshot.fence.collectionId);
  return after && isCurrent() && sameCollectionUiContext(after, before) && after.revision === before.revision ? eligible : null;
}

export function collectionReattachmentReadiness(expected: readonly CollectionSourceDescriptor[], has: (memberId: string) => boolean): Readonly<{ ready: boolean; missing: boolean }> {
  let attached = 0;
  for (const member of expected) if (has(member.memberId)) attached += 1;
  return { ready: attached > 0, missing: attached < expected.length };
}
