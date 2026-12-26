/** Exact opened-version handoffs use ordinary Start and Keep; serialized metadata never restores this session. */
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { hasAiMadePixels } from '@/lib/automation/generalImage/aiMadePixels';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { aiMarkChoice } from '@/lib/layer/aiMark';
import type { AiMade } from '@/model/Layer';
import { reserveCollectionEditionPixels, retainCollectionEditionPixels, cancelCollectionEditionPixelReservation, type CollectionEditionPixelReservation } from '@/lib/automation/generalImage/collection/collectionEditionPixels';
import { collectionEditionAccessFence } from '@/lib/automation/generalImage/collection/collectionEditionPersistence';
import { maximumCollectionPngBytes } from '@/lib/automation/generalImage/collection/collectionPixelCodec';
import { sealCollectionEdition, sameCollectionArtifactIdentity } from '@/lib/automation/generalImage/collection/collectionEditionProtocol';
import type { CollectionArtifactIdentity, CollectionEdition, CollectionEditionStore, CollectionEditionTaskLink } from '@/lib/automation/generalImage/collection/collectionEditionTypes';
import type { GeneralImageCapture, GeneralImagePixels, GeneralImagePublication, GeneralImageSourceBinding, GeneralImageTaskController, GeneralImageTaskInput, GeneralImageTaskView } from '@/lib/automation/generalImage/types';

export interface CollectionRevisionAdded { readonly edition: CollectionEdition; readonly artifact: CollectionArtifactIdentity; readonly png: Blob }
export interface CollectionRevisionAdmission { readonly taskId: string; readonly assignmentId: string }
export interface CollectionRevisionSession {
  start(controller: GeneralImageTaskController, input: GeneralImageTaskInput, store: CollectionEditionStore): Promise<boolean>;
  keep(controller: GeneralImageTaskController, review?: 'human'): Promise<GeneralImagePublication>;
  canAddReplacement(): boolean;
  addReplacement(store: CollectionEditionStore, selectionReason: string): Promise<CollectionRevisionAdded | null>;
  admission(): CollectionRevisionAdmission | null;
  stop(): void;
  dispose(): void;
}
interface Source {
  readonly capture: GeneralImageCapture;
  readonly edition: CollectionEdition;
  readonly memberId: string;
  readonly artifact: CollectionArtifactIdentity;
  readonly sourceAiMade?: AiMade;
  readonly isCurrent: () => boolean;
  readonly validateCurrent: () => Promise<boolean>;
  readonly selectionIsCurrent: () => boolean;
  readonly validateSelection: () => Promise<boolean>;
  readonly publicationIsCurrent: (binding: GeneralImageSourceBinding) => boolean;
}
interface Kept {
  readonly taskId: string; readonly candidateId: string; readonly pixels: GeneralImagePixels; readonly pixelDigest: string;
  readonly publication: Extract<GeneralImagePublication, { status: 'published' }>; readonly basis: 'human' | 'automation';
  readonly aiMade: AiMade | undefined;
}
const sessions = new WeakMap<object, CollectionRevisionSession>();
const keepKey = (view: GeneralImageTaskView) => JSON.stringify([view.taskId, view.selectedCandidateId]);
const sameBinding = (a: GeneralImageSourceBinding | null, b: GeneralImageSourceBinding) => a !== null
  && a.documentId === b.documentId && a.revision === b.revision && a.generation === b.generation;

/** Only the checked native opener binds a returned source object to its retained selection and publication owner. */
export function bindGeneralImageCollectionRevisionSource(opened: object, source: Source): void {
  let consumed = false, disposed = false, keeping = false, adding = false, added = false;
  let controller: GeneralImageTaskController | null = null;
  let admitted: CollectionRevisionAdmission | null = null;
  let kept: Kept | null = null;
  let link: CollectionEditionTaskLink | null = null;
  let linkStore: CollectionEditionStore | null = null;
  let linkWrites: Promise<void> = Promise.resolve();
  let linkFailed = false;
  let reservation: CollectionEditionPixelReservation | null = null;
  /** Results whose Keep through this session may have landed; a later press must never call them refused. */
  const unconfirmed = new Set<string>();
  /** A refusal by this session itself, before the controller is asked; a result that is kept already is not a refusal. */
  const refuse = (view: GeneralImageTaskView): GeneralImagePublication => ({
    status: view.steps.some(step => step.taskId === view.taskId && step.candidateId === view.selectedCandidateId) ? 'already-kept' : 'invalid' });
  const selectionCurrent = () => !disposed && source.selectionIsCurrent();
  const validSelection = async () => selectionCurrent() && await source.validateSelection() && selectionCurrent();
  const publicationCurrent = () => kept !== null && admitted !== null && controller?.getSnapshot().taskId === admitted.taskId
    && selectionCurrent() && source.publicationIsCurrent(kept.publication.binding);
  function releaseReservation() {
    const token = reservation; reservation = null;
    if (token) void cancelCollectionEditionPixelReservation(token, () => true).catch(() => {});
  }
  function recordLink(status: CollectionEditionTaskLink['status'], identity: CollectionRevisionAdmission | null) {
    linkWrites = linkWrites.then(async () => {
      if (linkFailed || !link || !linkStore) return;
      try {
        link = await linkStore.commitTaskLink({ edition: source.edition, expectedRevision: link.revision,
          link: { ...link, revision: link.revision + 1, status, taskId: identity?.taskId ?? null, assignmentId: identity?.assignmentId ?? null },
          // Stop revokes execution while the exact observed admission remains recordable as inert history.
          stillAuthorized: source.selectionIsCurrent });
      } catch { linkFailed = true; }
    });
  }
  const session: CollectionRevisionSession = {
    async start(next, input, store) {
      if (consumed || disposed) return false;
      consumed = true;
      try {
        const assets = input.assets.filter(asset => asset.role === 'source');
        if (assets.length !== 1 || !sameBinding(input.binding, source.capture.binding) || input.sourceKey !== source.capture.sourceKey
          || !source.isCurrent() || !await source.validateCurrent() || !source.isCurrent() || !await store.isCurrent(source.edition)) return false;
        const asset = assets[0]!;
        const bytes = decodeGeneralImagePixels(asset);
        if (!bytes) return false;
        let digest: string;
        try { digest = await digestGeneralImagePixelBytes(bytes); } finally { bytes.fill(0); }
        if (digest !== source.artifact.pixelDigest || asset.width !== source.artifact.width || asset.height !== source.artifact.height
          || !source.isCurrent() || !await validSelection()) return false;
        reservation = await reserveCollectionEditionPixels(source.edition, { reservationId: crypto.randomUUID(), width: source.artifact.width,
          height: source.artifact.height, maxBytes: maximumCollectionPngBytes(source.artifact.width, source.artifact.height) }, () => source.isCurrent() && selectionCurrent());
        if (!source.isCurrent() || !await validSelection()) { releaseReservation(); return false; }
        linkStore = store;
        link = await store.commitTaskLink({ edition: source.edition, expectedRevision: null, stillAuthorized: () => source.isCurrent() && selectionCurrent(),
          link: { linkId: crypto.randomUUID(), editionDigest: source.edition.contentDigest, memberId: source.memberId, artifact: source.artifact,
            taskId: null, assignmentId: null, status: 'admission-pending', revision: 1 } });
        if (!source.isCurrent() || !await validSelection()) { recordLink('admission-uncertain', null); releaseReservation(); return false; }
        controller = next;
        const previous = next.getSnapshot().taskId;
        const observe = () => {
          const view = next.getSnapshot();
          if (!admitted && view.taskId !== null && view.taskId !== previous && view.assignmentId !== null) {
            admitted = Object.freeze({ taskId: view.taskId, assignmentId: view.assignmentId });
            recordLink('admitted', admitted);
          }
        };
        const unsubscribe = next.subscribe(observe);
        try { await next.start(input); observe(); } finally { unsubscribe(); }
        if (!admitted) { recordLink('admission-uncertain', null); releaseReservation(); }
        return admitted !== null;
      } catch { if (link) recordLink('admission-uncertain', admitted); if (!admitted) releaseReservation(); return false; }
    },
    async keep(next, review) {
      if (keeping) return { status: 'running' };
      if (unconfirmed.has(keepKey(next.getSnapshot()))) return { status: 'uncertain' };
      if (disposed) return next.keep(review);
      if (next !== controller || !admitted) return refuse(next.getSnapshot());
      keeping = true;
      let publication: GeneralImagePublication | null = null;
      let calledFor: string | null = null;
      try {
        if (!await validSelection()) return refuse(next.getSnapshot());
        const before = next.getSnapshot();
        if (before.taskId !== admitted.taskId || before.assignmentId !== admitted.assignmentId) { kept = null; calledFor = keepKey(before); publication = await next.keep(review); return publication; }
        const candidate = before.candidates.find(value => value.id === before.selectedCandidateId);
        if (!candidate) return { status: 'invalid' };
        const aiMade: AiMade | undefined = hasAiMadePixels(candidate.pixels) ? 'part' : source.sourceAiMade;
        const pixels = Object.freeze({ width: candidate.pixels.width, height: candidate.pixels.height, rgbaBase64: candidate.pixels.rgbaBase64 });
        calledFor = keepKey(before);
        const result = await next.keep(review);
        publication = result;
        if (result.status !== 'published') return result;
        const after = next.getSnapshot();
        const step = after.steps.find(value => value.taskId === before.taskId && value.candidateId === candidate.id
          && value.historyEntryId === result.historyEntryId && value.layerId === result.layerId && value.form === result.form
          && value.sourceKey === result.sourceKey && sameBinding(value.binding, result.binding));
        if (!step || after.taskId !== admitted.taskId || after.assignmentId !== admitted.assignmentId
          || !source.publicationIsCurrent(result.binding) || !await validSelection()) return result;
        const bytes = decodeGeneralImagePixels(pixels);
        if (!bytes) return result;
        let digest: string;
        try { digest = await digestGeneralImagePixelBytes(bytes); } finally { bytes.fill(0); }
        if (digest !== step.candidateDigest || !source.publicationIsCurrent(result.binding) || !await validSelection()) return result;
        recordLink('published', admitted);
        kept = Object.freeze({ taskId: admitted.taskId, candidateId: candidate.id, pixels, pixelDigest: digest, publication: result, basis: step.basis === 'human' ? 'human' : 'automation', aiMade });
        return result;
      } catch { return publication ?? (calledFor !== null ? { status: 'uncertain' } : { status: 'failed' }); }
      finally {
        // A Keep that was called and gave no answer may have landed.
        if (calledFor !== null && (publication === null || publication.status === 'uncertain')) unconfirmed.add(calledFor);
        keeping = false;
      }
    },
    canAddReplacement: () => !adding && !added && publicationCurrent(),
    async addReplacement(store, selectionReason) {
      if (adding || added || !publicationCurrent() || !kept) return null;
      adding = true;
      const candidate = kept;
      let attempted: CollectionRevisionAdded | null = null;
      try {
        await linkWrites;
        if (linkFailed || !link || link.status !== 'published' || !reservation) return null;
        if (!await validSelection() || !await store.isCurrent(source.edition) || !publicationCurrent()) return null;
        const accessFence = collectionEditionAccessFence(source.edition);
        if (!accessFence) return null;
        const parent = await store.read(accessFence, source.edition.editionId, source.edition.revision);
        const slot = parent?.slots.find(value => value.memberId === source.memberId);
        if (!parent || parent.contentDigest !== source.edition.contentDigest || !slot?.artifact
          || !sameCollectionArtifactIdentity(slot.artifact.identity, source.artifact) || !publicationCurrent()) return null;
        const bytes = decodeGeneralImagePixels(candidate.pixels);
        if (!bytes) return null;
        let encoded: Uint8Array;
        try {
          const raw = encodeRgba8Png({ width: candidate.pixels.width, height: candidate.pixels.height, data: bytes });
          if (candidate.aiMade && aiMarkChoice.getState().on) {
            try { encoded = embedPngExportMetadata(raw, fileMetadata(undefined, candidate.aiMade)); } finally { raw.fill(0); }
          } else {
            encoded = raw;
          }
        } finally { bytes.fill(0); }
        let pngDigest: string;
        let png: Blob;
        try { pngDigest = await sha256Bytes(encoded); png = new Blob([encoded as BlobPart], { type: 'image/png' }); } finally { encoded.fill(0); }
        if (!await validSelection() || !publicationCurrent()) return null;
        const identity: CollectionArtifactIdentity = Object.freeze({ artifactId: crypto.randomUUID(), pngDigest, pngBytes: png.size,
          pixelDigest: candidate.pixelDigest, width: candidate.pixels.width, height: candidate.pixels.height });
        const edition = await sealCollectionEdition({ schema: 'collection-edition-v1', editionId: parent.state === 'draft' ? parent.editionId : crypto.randomUUID(), fence: accessFence,
          manifestDigest: parent.manifestDigest, revision: parent.state === 'draft' ? parent.revision + 1 : 1,
          parentEditionDigest: parent.state === 'draft' ? parent.parentEditionDigest : parent.contentDigest, state: 'draft',
          slots: parent.slots.map(value => value.memberId !== source.memberId ? value : { ...value, selectionReason,
            artifact: { identity, origin: { kind: 'individual-revision', parentArtifactId: source.artifact.artifactId, parentPngDigest: source.artifact.pngDigest,
              taskId: candidate.taskId, candidateId: candidate.candidateId, publicationId: candidate.publication.historyEntryId } },
            reviews: [{ reviewId: crypto.randomUUID(), artifactId: identity.artifactId, pngDigest, revision: 1, scope: 'unknown', maskDigest: null,
              verdict: 'partial', basis: candidate.basis, independent: null, criteriaDigest: null, openFindingIds: [], resolvedFindingIds: [], evidenceIds: [candidate.publication.historyEntryId] }] }) });
        if (!await validSelection() || !publicationCurrent()) return null;
        // Consume before the persistence await: an unknown commit cannot issue another edition from this Keep.
        added = true;
        attempted = { edition, artifact: identity, png };
        await retainCollectionEditionPixels(reservation, identity, png, publicationCurrent);
        reservation = null;
        if (!await validSelection() || !publicationCurrent()) return null;
        const committed = await store.commit({ edition, expected: parent.state === 'draft' ? { revision: parent.revision, contentDigest: parent.contentDigest } : null, stillAuthorized: publicationCurrent });
        kept = null;
        return Object.freeze({ edition: committed, artifact: identity, png });
      } catch {
        if (attempted) {
          try {
            const observed = await store.read(attempted.edition.fence, attempted.edition.editionId, attempted.edition.revision);
            if (observed?.contentDigest === attempted.edition.contentDigest) { kept = null; return Object.freeze({ ...attempted, edition: observed }); }
          } catch { /* An unobserved commit remains uncertain and is never resubmitted. */ }
        }
        return null;
      } finally { adding = false; }
    },
    admission: () => admitted,
    stop() { disposed = true; kept = null; releaseReservation(); },
    dispose() { disposed = true; kept = null; releaseReservation(); },
  };
  sessions.set(opened, session);
}
export function getGeneralImageCollectionRevisionSession(opened: object): CollectionRevisionSession | null { return sessions.get(opened) ?? null; }
