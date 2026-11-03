/** Explicit per-result export frees bounded retained pixels only after checked disk readback. */
import { verifyCollectionEdition } from './collectionEditionProtocol';
import { createCollectionArtifactDelivery, type CollectionEditionDeliveryControl, type CollectionEditionDeliveryPorts } from './collectionEditionDelivery';
import { grantCollectionDestination } from './collectionFilesystem';
import { collectionEditionAccessFence } from './collectionEditionPersistence';
import type { CollectionEdition, CollectionEditionDestination, CollectionEditionWrite } from './collectionEditionTypes';

export interface CollectionArtifactDeliveryOutcome {
  readonly status: 'written' | 'delivery-uncertain';
  readonly write: CollectionEditionWrite;
  readonly released: boolean;
}
export interface CollectionArtifactDeliveryActions {
  chooseArtifactDestination(edition: CollectionEdition, control: CollectionEditionDeliveryControl): Promise<{ readonly destinationId: string; readonly folderName: string }>;
  inspectArtifactDestination(edition: CollectionEdition): Promise<'unsupported' | 'missing' | PermissionState>;
  renewArtifactDestination(edition: CollectionEdition, control: CollectionEditionDeliveryControl): Promise<{ readonly destinationId: string; readonly folderName: string }>;
  deliverArtifact(edition: CollectionEdition, memberId: string, control: CollectionEditionDeliveryControl): Promise<CollectionArtifactDeliveryOutcome>;
  reconcileArtifact(edition: CollectionEdition, memberId: string, control: CollectionEditionDeliveryControl): Promise<CollectionArtifactDeliveryOutcome>;
  revokeArtifactDelivery(): void;
}
interface DeliveryLock { begin(): void; end(): void }
export const collectionEditionDeliveryBinding = (edition: CollectionEdition) => {
  const f = collectionEditionAccessFence(edition);
  if (!f) throw new Error('edition-current-access-required');
  return JSON.stringify([edition.editionId, f.projectId, f.projectIncarnation, f.collectionId, f.generation, f.collectionEpoch, f.forgetEpoch, f.eraseEpoch]);
};
const binding = collectionEditionDeliveryBinding;
const summary = (destination: CollectionEditionDestination) => ({ destinationId: destination.destinationId, folderName: destination.directoryName });

export function createCollectionArtifactDeliveryActions(ports: CollectionEditionDeliveryPorts, lock: DeliveryLock): CollectionArtifactDeliveryActions {
  const { filesystem, store } = ports;
  const engine = createCollectionArtifactDelivery(ports);
  let generation = 0;
  let active: { binding: string; destination: CollectionEditionDestination } | null = null;
  let inspected: { binding: string; destination: CollectionEditionDestination } | null = null;
  const live = (control: CollectionEditionDeliveryControl, epoch: number) => {
    try { return generation === epoch && !control.signal?.aborted && control.isCurrent(); } catch { return false; }
  };
  async function currentEdition(value: CollectionEdition) {
    if (!await verifyCollectionEdition(value) || !await store.isCurrent(value)) throw new Error('edition-not-current');
    // Store-issued access binds this object to the current lifecycle, independently of its origin fence.
    return value;
  }
  async function destinationCurrent(edition: CollectionEdition, destination: CollectionEditionDestination, current: () => boolean) {
    const saved = await store.readArtifactDestination(edition);
    if (!current() || !await store.isCurrent(edition) || !saved || saved.destinationId !== destination.destinationId
      || saved.directoryName !== destination.directoryName || !await saved.handle.isSameEntry(destination.handle)
      || !current()) throw new Error('edition-artifact-destination-stale');
  }
  async function deliver(value: CollectionEdition, memberId: string, control: CollectionEditionDeliveryControl, reconcile: boolean): Promise<CollectionArtifactDeliveryOutcome> {
    lock.begin();
    const epoch = generation, current = () => live(control, epoch);
    try {
      if (!ports.releaseWrittenArtifact) throw new Error('edition-artifact-release-unavailable');
      const edition = await currentEdition(value), grant = active;
      if (!current() || !grant || grant.binding !== binding(edition)) throw new Error('edition-artifact-export-grant-required');
      const index = edition.slots.findIndex(slot => slot.memberId === memberId);
      if (index < 0 || !edition.slots[index]!.artifact) throw new Error('edition-artifact-unavailable');
      await destinationCurrent(edition, grant.destination, current);
      const writes = await store.readArtifactWrites(edition, memberId);
      if (writes.length > 1) throw new Error('edition-artifact-write-history-mismatch');
      const prior = writes[0];
      if (prior && (prior.destinationId !== grant.destination.destinationId || prior.directoryName !== grant.destination.directoryName)) throw new Error('edition-artifact-write-destination-mismatch');
      if (reconcile && !prior || !reconcile && prior && prior.state !== 'written') throw new Error('edition-artifact-reconciliation-required');
      const write = prior ? await engine.reconcile(edition, grant.destination, prior, current)
        : await engine.writeArtifact(edition, grant.destination, index, control, current);
      let released = false;
      if (write.state === 'written' && current()) {
        try {
          await destinationCurrent(edition, grant.destination, current);
          await ports.releaseWrittenArtifact(edition, memberId, write, current);
          released = true;
        } catch { /* Delivery evidence survives a refused release; retained pixels remain recoverable. */ }
      }
      await control.onProgress?.();
      return { status: write.state === 'written' ? 'written' : 'delivery-uncertain', write, released };
    } finally { lock.end(); }
  }
  return {
    chooseArtifactDestination(value, control) {
      lock.begin();
      generation += 1; active = null; inspected = null;
      const epoch = generation, current = () => live(control, epoch);
      let edition: CollectionEdition | null = null;
      const assertCurrent = async () => {
        if (!current()) throw new Error('edition-delivery-stopped');
        edition = await currentEdition(value);
        if (await store.readArtifactDestination(edition) !== null || !current()) throw new Error('edition-artifact-destination-already-selected');
      };
      return grantCollectionDestination(filesystem, value.fence, async record => {
        if (!edition || !current()) throw new Error('edition-delivery-stopped');
        await store.saveArtifactDestination(edition, { destinationId: record.destinationId, directoryName: record.folderName, handle: record.directory }, current);
      }, assertCurrent, ports.randomUUID).then(async record => {
        if (!edition || !current()) throw new Error('edition-delivery-stopped');
        const destination = { destinationId: record.destinationId, directoryName: record.folderName, handle: record.directory };
        await destinationCurrent(edition, destination, current);
        active = { binding: binding(edition), destination }; inspected = active;
        return summary(destination);
      }).finally(() => lock.end());
    },
    async inspectArtifactDestination(value) {
      const edition = await currentEdition(value), destination = await store.readArtifactDestination(edition);
      inspected = destination ? { binding: binding(edition), destination } : null;
      if (!filesystem.supported) return 'unsupported';
      return destination ? filesystem.permission(destination.handle) : 'missing';
    },
    async renewArtifactDestination(value, control) {
      lock.begin();
      generation += 1; active = null;
      const epoch = generation, current = () => live(control, epoch), cached = inspected;
      try {
        if (!cached || cached.binding !== binding(value) || !current()) throw new Error('edition-artifact-destination-inspection-required');
        const permission = filesystem.requestPermission(cached.destination.handle);
        if (await permission !== 'granted') throw new Error('edition-destination-permission');
        const edition = await currentEdition(value);
        await destinationCurrent(edition, cached.destination, current);
        active = cached;
        return summary(cached.destination);
      } finally { lock.end(); }
    },
    deliverArtifact: (edition, memberId, control) => deliver(edition, memberId, control, false),
    reconcileArtifact: (edition, memberId, control) => deliver(edition, memberId, control, true),
    revokeArtifactDelivery() { generation += 1; active = null; inspected = null; },
  };
}
