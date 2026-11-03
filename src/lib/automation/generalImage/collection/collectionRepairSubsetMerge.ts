import { collectionEditionAccessFence } from './collectionEditionPersistence';
import { acquireCollectionRevisionChildResult } from './collectionRevisionChildResult';
import { sealCollectionEdition, sameCollectionArtifactIdentity } from './collectionEditionProtocol';
import type { CollectionEdition, CollectionEditionSlot, CollectionEditionStore, CollectionEditionSubsetLink } from './collectionEditionTypes';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionResultIdentity } from './collectionProtocol';
import type { GeneralImageCollectionFence, GeneralImageCollectionStorePort } from './collectionStoreTypes';
import type { GeneralImageCollectionManifest } from './collectionTypes';
import type { CollectionRepairSubset } from './collectionRepairSubset';

type Control = Readonly<{ signal?: AbortSignal; isCurrent: () => boolean }>;
type Ports = Readonly<{ editions: CollectionEditionStore; collections: GeneralImageCollectionStorePort }>;
function authorized(control: Control): boolean { return !control.signal?.aborted && control.isCurrent(); }
function assertAuthorized(control: Control): void { if (!authorized(control)) throw new Error('collection-subset-stale'); }
/** Stop changes generation; historical admission still binds the same collection incarnation. */
function sameChildLifecycle(current: GeneralImageCollectionFence, admitted: GeneralImageCollectionFence): boolean {
  return current.projectId === admitted.projectId && current.projectIncarnation === admitted.projectIncarnation
    && current.collectionId === admitted.collectionId && current.collectionEpoch === admitted.collectionEpoch
    && current.forgetEpoch === admitted.forgetEpoch && current.eraseEpoch === admitted.eraseEpoch && current.generation >= admitted.generation;
}
function matchesSources(manifest: GeneralImageCollectionManifest, link: CollectionEditionSubsetLink): boolean {
  return manifest.collectionId === link.collectionId && manifest.members.length === link.mapping.length && manifest.members.every((member, index) => {
    const mapped = link.mapping[index];
    return member.kind === 'image' && member.memberId === mapped.memberId && member.index === index
      && member.source.originalSha256 === mapped.artifact.pngDigest && member.source.encodedBytes === mapped.artifact.pngBytes
      && member.source.sourcePixelDigest === mapped.artifact.pixelDigest && member.source.width === mapped.artifact.width && member.source.height === mapped.artifact.height;
  });
}
async function checkedLink(ports: Ports, edition: CollectionEdition, link: CollectionEditionSubsetLink, control: Control): Promise<void> {
  assertAuthorized(control);
  if (!await ports.editions.isCurrent(edition)) throw new Error('collection-subset-parent-stale');
  assertAuthorized(control);
  const stored = (await ports.editions.readSubsetLinks(edition)).find(row => row.linkId === link.linkId);
  assertAuthorized(control);
  if (!stored || JSON.stringify(stored) !== JSON.stringify(link) || link.editionDigest !== edition.contentDigest
    || link.mapping.some(row => { const slot = edition.slots.find(item => item.memberId === row.parentMemberId); return !slot?.artifact || !sameCollectionArtifactIdentity(slot.artifact.identity, row.artifact); })) throw new Error('collection-subset-link-stale');
}

/** Persist the inert preparation before the sole ordinary Start; a failure never dispatches a replacement Start. */
export async function prepareCollectionSubsetAdmission(ports: Ports, subset: CollectionRepairSubset, manifest: GeneralImageCollectionManifest, control: Control): Promise<CollectionEditionSubsetLink> {
  assertAuthorized(control);
  if (!await subset.validateCurrent()) throw new Error('collection-subset-parent-stale');
  assertAuthorized(control);
  const prepared = subset.bindAdmission(manifest);
  const link: CollectionEditionSubsetLink = { linkId: `subset-${crypto.randomUUID()}`, editionDigest: prepared.parentEdition.contentDigest,
    collectionId: prepared.collectionId, mapping: prepared.mapping, admittedFence: null, manifestDigest: null, status: 'admission-pending', revision: 1 };
  return ports.editions.commitSubsetLink({ edition: prepared.parentEdition, link, expectedRevision: null, stillAuthorized: () => authorized(control) && subset.isCurrent() });
}

/** Actual browser collection storage, not a prepared manifest or callback assertion, establishes admission. */
export async function acknowledgeCollectionSubsetAdmission(ports: Ports, edition: CollectionEdition, link: CollectionEditionSubsetLink, control: Control): Promise<CollectionEditionSubsetLink> {
  await checkedLink(ports, edition, link, control);
  if (link.status !== 'admission-pending' && link.status !== 'admission-uncertain') throw new Error('collection-subset-already-admitted');
  const snapshot = await ports.collections.read(edition.fence.projectId, link.collectionId);
  assertAuthorized(control);
  if (!snapshot || snapshot.fence.projectIncarnation !== edition.fence.projectIncarnation || snapshot.fence.forgetEpoch !== edition.fence.forgetEpoch
    || snapshot.fence.eraseEpoch !== edition.fence.eraseEpoch || !matchesSources(snapshot.manifest, link)
    || await digestGeneralImageCollectionManifest(snapshot.manifest) !== snapshot.manifestDigest) throw new Error('collection-subset-admission-unresolved');
  assertAuthorized(control);
  await checkedLink(ports, edition, link, control);
  return ports.editions.commitSubsetLink({ edition, link: { ...link, admittedFence: snapshot.fence, manifestDigest: snapshot.manifestDigest, status: 'admitted', revision: link.revision + 1 }, expectedRevision: link.revision, stillAuthorized: () => authorized(control) });
}

/** Retain an unresolved Start without issuing another request or claiming worker admission. */
export async function markCollectionSubsetAdmissionUncertain(ports: Ports, edition: CollectionEdition, link: CollectionEditionSubsetLink, control: Control): Promise<CollectionEditionSubsetLink> {
  await checkedLink(ports, edition, link, control);
  if (link.status !== 'admission-pending') throw new Error('collection-subset-admission-state');
  return ports.editions.commitSubsetLink({ edition, link: { ...link, status: 'admission-uncertain', revision: link.revision + 1 }, expectedRevision: link.revision, stillAuthorized: () => authorized(control) });
}

/** Every selected ready output must be acquired; unselected members keep their original selections. */
export async function mergeReviewedCollectionSubset(ports: Ports, input: Readonly<{ edition: CollectionEdition; link: CollectionEditionSubsetLink; reviewedMemberIds: readonly string[] }> & Control): Promise<Readonly<{ edition: CollectionEdition; unresolvedMemberIds: readonly string[] }>> {
  const { edition, link } = input;
  const ids = [...input.reviewedMemberIds];
  const signal = input.signal ?? new AbortController().signal;
  if (edition.state !== 'frozen' || link.status !== 'admitted' || !link.admittedFence || !link.manifestDigest || ids.length < 1 || ids.length > 500
    || new Set(ids).size !== ids.length || ids.some(id => !link.mapping.some(row => row.memberId === id))) throw new Error('collection-subset-selection-invalid');
  await checkedLink(ports, edition, link, input);
  const result = await ports.collections.withLease(link.collectionId, async () => {
    const snapshot = await ports.collections.read(edition.fence.projectId, link.collectionId);
    assertAuthorized(input);
    if (!snapshot || !sameChildLifecycle(snapshot.fence, link.admittedFence!) || snapshot.manifestDigest !== link.manifestDigest
      || !matchesSources(snapshot.manifest, link) || await digestGeneralImageCollectionManifest(snapshot.manifest) !== link.manifestDigest) throw new Error('collection-subset-admission-stale');
    assertAuthorized(input);
    const replacements = new Map<string, CollectionEditionSlot>();
    const unresolved = new Set(link.mapping.map(row => row.memberId));
    for (const id of ids) {
      assertAuthorized(input);
      const index = link.mapping.findIndex(row => row.memberId === id);
      const mapping = link.mapping[index];
      const [item] = await ports.collections.readPage({ fence: snapshot.fence, offset: index, limit: 1 });
      assertAuthorized(input);
      if (!item || item.memberId !== id || item.executionState !== 'ready' || !item.result) throw new Error('collection-subset-result-required');
      const checked = await acquireCollectionRevisionChildResult({ snapshot, memberId: id, expectedRevision: item.revision,
        expectedResult: item.result, store: ports.collections, signal, isCurrent: () => authorized(input) });
      if (!checked) { assertAuthorized(input); throw new Error('collection-subset-result-required'); }
      try {
        assertAuthorized(input);
        const identity = checked.identity;
        if (identity.collectionId !== link.collectionId || identity.memberId !== id || identity.manifestDigest !== link.manifestDigest
          || identity.sourceOriginalSha256 !== mapping.artifact.pngDigest || identity.sourcePixelDigest !== mapping.artifact.pixelDigest) throw new Error('collection-subset-result-mismatch');
        const resultDigest = await digestGeneralImageCollectionResultIdentity(identity);
        assertAuthorized(input);
        if (!await checked.validateCurrent()) throw new Error('collection-subset-result-stale');
        assertAuthorized(input);
        const slot = edition.slots.find(row => row.memberId === mapping.parentMemberId)!;
        replacements.set(slot.memberId, { ...slot, artifact: { identity: { artifactId: `artifact-${crypto.randomUUID()}`, pngDigest: identity.candidatePngDigest,
          pngBytes: checked.png.size, pixelDigest: identity.candidatePixelDigest, width: mapping.artifact.width, height: mapping.artifact.height },
          origin: { kind: 'collection-revision', parentArtifactId: mapping.artifact.artifactId, parentPngDigest: mapping.artifact.pngDigest,
            collectionId: link.collectionId, resultDigest, deliveryIntentId: checked.deliveryIntentId } }, reviews: [], selectionReason: 'Explicitly reviewed repair collection replacement' });
        unresolved.delete(id);
      } finally { checked.release(); }
    }
    if (!replacements.size) throw new Error('collection-subset-no-ready-replacements');
    await checkedLink(ports, edition, link, input);
    const accessFence = collectionEditionAccessFence(edition);
    if (!accessFence) throw new Error('collection-subset-parent-stale');
    const child = await sealCollectionEdition({ schema: 'collection-edition-v1', editionId: `edition-${crypto.randomUUID()}`, fence: accessFence,
      manifestDigest: edition.manifestDigest, revision: 1, parentEditionDigest: edition.contentDigest, state: 'draft', slots: edition.slots.map(slot => replacements.get(slot.memberId) ?? slot) });
    assertAuthorized(input);
    const committed = await ports.editions.commit({ edition: child, expected: null,
      subsetCompletion: { sourceEdition: edition, currentChildFence: snapshot.fence, link: { ...link, status: 'merged', revision: link.revision + 1 }, expectedRevision: link.revision },
      stillAuthorized: () => authorized(input) });
    assertAuthorized(input);
    return Object.freeze({ edition: committed, unresolvedMemberIds: Object.freeze([...unresolved]) });
  });
  if (!result) throw new Error('collection-subset-busy');
  return result;
}
