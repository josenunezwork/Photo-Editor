/** Reads exact collection origins for an inert initial edition, without issuing delivery or task authority. */
import { runImageCollectionTransaction } from '@/lib/library/imageCollectionAccess';
import { collectionForgetKey, IMAGE_COLLECTION_ERASE_ID } from '@/lib/library/imageCollectionSchema';
import { checkCollectionResultPng } from './collectionPixelCodec';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionResultIdentity,
  verifyGeneralImageCollectionManifest, verifyGeneralImageCollectionResultIdentity } from './collectionProtocol';
import { collectionEpoch, readCollectionSpool, readStoredCollectionHeader, readStoredCollectionItems, sameCollectionFence } from './collectionStoredRecords';
import type { CollectionEditionArtifact, CollectionEditionSlot } from './collectionEditionTypes';
import type { GeneralImageCollectionSnapshot } from './collectionStoreTypes';

export class CollectionEditionBootstrapReadError extends Error {
  constructor(readonly reason: 'stale' | 'invalid') { super(`Collection edition bootstrap ${reason}.`); }
}
export interface CollectionEditionBootstrapControl { readonly signal: AbortSignal; readonly isCurrent: () => boolean }
export function collectionEditionBootstrapAuthorized(control: CollectionEditionBootstrapControl): boolean {
  try { return !control.signal.aborted && control.isCurrent(); } catch { return false; }
}
function authorized(control: CollectionEditionBootstrapControl): void {
  if (!collectionEditionBootstrapAuthorized(control)) throw new CollectionEditionBootstrapReadError('stale');
}

/** The expected snapshot selects a revision; all selected metadata comes from checked stored rows. */
export async function readCollectionEditionBootstrapSlots(expected: GeneralImageCollectionSnapshot, control: CollectionEditionBootstrapControl): Promise<readonly CollectionEditionSlot[]> {
  authorized(control);
  const captured = await runImageCollectionTransaction(expected.fence.projectId, 'readonly', view => {
    authorized(control);
    const header = readStoredCollectionHeader(view.rows, expected.fence.projectId, expected.fence.collectionId);
    if (!header || view.incarnation !== expected.fence.projectIncarnation
      || collectionEpoch(view.rows.headers, collectionForgetKey(expected.fence.projectId)) !== expected.fence.forgetEpoch
      || collectionEpoch(view.rows.headers, IMAGE_COLLECTION_ERASE_ID) !== expected.fence.eraseEpoch
      || !sameCollectionFence(header.fence, expected.fence) || header.revision !== expected.revision
      || header.manifestDigest !== expected.manifestDigest) throw new CollectionEditionBootstrapReadError('stale');
    const items = readStoredCollectionItems(view.rows, header);
    return { header, items, retained: items.map(item => readCollectionSpool(view.rows, header, item.memberId).resultPng) };
  });
  authorized(control);
  const { header, items, retained } = captured;
  if (!await verifyGeneralImageCollectionManifest(header.manifest)) throw new CollectionEditionBootstrapReadError('invalid');
  authorized(control);
  if (await digestGeneralImageCollectionManifest(header.manifest) !== header.manifestDigest) throw new CollectionEditionBootstrapReadError('invalid');
  authorized(control);
  const slots: CollectionEditionSlot[] = [];
  for (const [index, member] of header.manifest.members.entries()) {
    authorized(control);
    const item = items[index]!;
    const result = item.terminal?.result;
    let artifact: CollectionEditionArtifact | null = null;
    const priorState = `Prior outcome: ${item.executionState}; delivery: ${item.deliveryState}.`;
    let selectionReason = member.kind === 'unsupported'
      ? `Unsupported census member (${member.reason}); no artifact selected.`
      : `No checked full-size result selected. ${priorState}`;
    if (member.kind === 'image' && result && result.collectionId === header.fence.collectionId
      && result.memberId === member.memberId && result.attemptId === item.attemptId
      && await verifyGeneralImageCollectionResultIdentity(result, header.manifest, header.parentReceipt ?? undefined)) {
      authorized(control);
      const resultDigest = await digestGeneralImageCollectionResultIdentity(result);
      authorized(control);
      const delivery = item.deliveryIntent;
      const exactDelivery = delivery !== null && delivery.collectionId === result.collectionId
        && delivery.memberId === result.memberId && delivery.attemptId === result.attemptId
        && delivery.resultDigest === resultDigest && delivery.candidatePngDigest === result.candidatePngDigest;
      let pngBytes: number | null = null;
      let deliveryIntentId: string | null = null;
      const png = retained[index];
      if (png) {
        try {
          const checked = await checkCollectionResultPng(png, result, member.source);
          authorized(control);
          pngBytes = checked.png.size;
          selectionReason = `Exact retained result selected. ${priorState} No edition review inferred.`;
        } catch (error) {
          if (error instanceof CollectionEditionBootstrapReadError) throw error;
          selectionReason = `Retained full-size bytes did not verify; no artifact selected. ${priorState}`;
        }
      }
      // A written receipt binds an external file identity, not its continued availability.
      if (pngBytes === null && item.deliveryState === 'written' && delivery && exactDelivery) {
        pngBytes = delivery.pngBytes;
        deliveryIntentId = delivery.intentId;
        selectionReason = `Recorded written result selected; external bytes require fresh acquisition. ${priorState} No edition review inferred.`;
      } else if (pngBytes !== null && delivery && exactDelivery && delivery.pngBytes === pngBytes && item.deliveryState === 'written') {
        deliveryIntentId = delivery.intentId;
      }
      if (pngBytes !== null) artifact = {
        identity: { artifactId: `artifact_${resultDigest}`, pngDigest: result.candidatePngDigest, pngBytes,
          pixelDigest: result.candidatePixelDigest, width: member.source.width, height: member.source.height },
        origin: { kind: 'collection-result', resultDigest, deliveryIntentId },
      };
    }
    authorized(control);
    slots.push({ memberId: member.memberId, groupId: null, label: item.name,
      sourceDigest: member.kind === 'image' ? member.source.sourcePixelDigest : null, artifact, reviews: [], selectionReason });
  }
  return slots;
}
