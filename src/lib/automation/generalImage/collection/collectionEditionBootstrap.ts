/** Explicit initial-edition creation keeps the complete census and never promotes display evidence into review. */
import { sealCollectionEdition } from './collectionEditionProtocol';
import { collectionId } from './collectionGuards';
import { collectionEditionBootstrapAuthorized, CollectionEditionBootstrapReadError, readCollectionEditionBootstrapSlots,
  type CollectionEditionBootstrapControl } from './collectionEditionBootstrapRead';
import { sameCollectionFence } from './collectionStoredRecords';
import type { CollectionEdition, CollectionEditionStore } from './collectionEditionTypes';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from './collectionStoreTypes';

export type CollectionEditionBootstrapResult = Readonly<{ kind: 'created'; edition: CollectionEdition }>
  | Readonly<{ kind: 'refused'; reason: 'stale' | 'busy' | 'unavailable' | 'invalid' }>;

export async function bootstrapCollectionEdition(input: CollectionEditionBootstrapControl & Readonly<{
  store: Pick<GeneralImageCollectionStorePort, 'read' | 'withLease'>;
  editions: CollectionEditionStore; snapshot: GeneralImageCollectionSnapshot; editionId?: string;
}>): Promise<CollectionEditionBootstrapResult> {
  const current = () => collectionEditionBootstrapAuthorized(input);
  if (!current()) return { kind: 'refused', reason: 'stale' };
  const editionId = input.editionId ?? crypto.randomUUID();
  if (!collectionId(editionId)) return { kind: 'refused', reason: 'invalid' };
  try {
    const result = await input.store.withLease<CollectionEditionBootstrapResult>(input.snapshot.fence.collectionId, async () => {
      if (!current()) return { kind: 'refused', reason: 'stale' };
      const snapshot = await input.store.read(input.snapshot.fence.projectId, input.snapshot.fence.collectionId);
      if (!current() || !snapshot || !sameCollectionFence(snapshot.fence, input.snapshot.fence)
        || snapshot.revision !== input.snapshot.revision || snapshot.manifestDigest !== input.snapshot.manifestDigest) return { kind: 'refused', reason: 'stale' };
      const slots = await readCollectionEditionBootstrapSlots(snapshot, input);
      if (!current()) return { kind: 'refused', reason: 'stale' };
      const edition = await sealCollectionEdition({ schema: 'collection-edition-v1', editionId, fence: snapshot.fence,
        manifestDigest: snapshot.manifestDigest, revision: 1, parentEditionDigest: null, state: 'draft', slots });
      if (!current()) return { kind: 'refused', reason: 'stale' };
      const saved = await input.editions.commit({ edition, expected: null, expectedCollectionRevision: snapshot.revision, stillAuthorized: current });
      // The stored revision is inert even if its initiating view closes after commit.
      return { kind: 'created', edition: saved };
    });
    return result ?? { kind: 'refused', reason: 'busy' };
  } catch (error) {
    return { kind: 'refused', reason: !current() ? 'stale' : error instanceof CollectionEditionBootstrapReadError ? error.reason : 'unavailable' };
  }
}
