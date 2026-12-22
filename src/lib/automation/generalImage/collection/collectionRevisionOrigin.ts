/** Actual stored result origins bind revision reads; preview pixels never satisfy this boundary. */
import { runImageCollectionTransaction } from '@/lib/library/imageCollectionAccess';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { collectionForgetKey, IMAGE_COLLECTION_ERASE_ID } from '@/lib/library/imageCollectionSchema';
import { COLLECTION_JSON_BUDGET } from './collectionGuards';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionResultIdentity,
  verifyGeneralImageCollectionManifest, verifyGeneralImageCollectionResultIdentity } from './collectionProtocol';
import { collectionEpoch, readCollectionSpool, readStoredCollectionHeader, readStoredCollectionItems, sameCollectionFence } from './collectionStoredRecords';
import type { CollectionEditionArtifact } from './collectionEditionTypes';
import type { GeneralImageCollectionSnapshot } from './collectionStoreTypes';

const signature = (value: unknown): string => canonicalStableJson(value, COLLECTION_JSON_BUDGET);

/** Nonready results remain eligible only when their real terminal result and full bytes still exist. */
export async function readCollectionRevisionOrigin(expected: GeneralImageCollectionSnapshot, artifact: CollectionEditionArtifact,
  current: () => Promise<boolean>) {
  if (artifact.origin.kind === 'individual-revision' || !await current()) return null;
  const origin = artifact.origin, identity = artifact.identity;
  const read = (initial = false) => runImageCollectionTransaction(expected.fence.projectId, 'readonly', view => {
    const header = readStoredCollectionHeader(view.rows, expected.fence.projectId, expected.fence.collectionId);
    if (!header || view.incarnation !== expected.fence.projectIncarnation
      || collectionEpoch(view.rows.headers, collectionForgetKey(expected.fence.projectId)) !== expected.fence.forgetEpoch
      || collectionEpoch(view.rows.headers, IMAGE_COLLECTION_ERASE_ID) !== expected.fence.eraseEpoch
      || !sameCollectionFence(header.fence, expected.fence) || initial && header.revision !== expected.revision
      || header.manifestDigest !== expected.manifestDigest) return null;
    return { header, items: readStoredCollectionItems(view.rows, header) };
  });
  const captured = await read(true);
  if (!captured || !await current()) return null;
  if (!await verifyGeneralImageCollectionManifest(captured.header.manifest) || !await current()) return null;
  if (await digestGeneralImageCollectionManifest(captured.header.manifest) !== captured.header.manifestDigest || !await current()) return null;
  for (const item of captured.items) {
    const result = item.terminal?.result, member = captured.header.manifest.members[item.index];
    if (!result || !member || member.kind !== 'image' || result.collectionId !== expected.fence.collectionId
      || result.memberId !== item.memberId || result.attemptId !== item.attemptId
      || result.candidatePngDigest !== identity.pngDigest || result.candidatePixelDigest !== identity.pixelDigest
      || member.source.width !== identity.width || member.source.height !== identity.height) continue;
    if (!await verifyGeneralImageCollectionResultIdentity(result, captured.header.manifest, captured.header.parentReceipt ?? undefined) || !await current()) return null;
    if (await digestGeneralImageCollectionResultIdentity(result) !== origin.resultDigest) { if (!await current()) return null; continue; }
    if (!await current()) return null;
    const itemSignature = signature(item);
    const validateCurrent = async (): Promise<boolean> => {
      if (!await current()) return false;
      const fresh = await read();
      return !!fresh && await current() && signature(fresh.items.find(row => row.memberId === item.memberId) ?? null) === itemSignature;
    };
    const png = await runImageCollectionTransaction(expected.fence.projectId, 'readonly', view => {
      const header = readStoredCollectionHeader(view.rows, expected.fence.projectId, expected.fence.collectionId);
      if (!header || view.incarnation !== expected.fence.projectIncarnation || !sameCollectionFence(header.fence, expected.fence)
        || header.manifestDigest !== expected.manifestDigest
        || collectionEpoch(view.rows.headers, collectionForgetKey(expected.fence.projectId)) !== expected.fence.forgetEpoch
        || collectionEpoch(view.rows.headers, IMAGE_COLLECTION_ERASE_ID) !== expected.fence.eraseEpoch
        || signature(readStoredCollectionItems(view.rows, header).find(row => row.memberId === item.memberId) ?? null) !== itemSignature) return null;
      return readCollectionSpool(view.rows, header, item.memberId).resultPng;
    });
    if (!await validateCurrent()) return null;
    const intent = item.deliveryIntent;
    const delivery = item.deliveryState === 'written' && intent && intent.intentId === origin.deliveryIntentId
      && intent.resultDigest === origin.resultDigest && intent.candidatePngDigest === identity.pngDigest
      && intent.pngBytes === identity.pngBytes ? intent : null;
    return { png, delivery, validateCurrent };
  }
  return null;
}
