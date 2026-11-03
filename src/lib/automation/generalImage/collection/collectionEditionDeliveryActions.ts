/** Explicit edition export grants are session-local and independent of computation grants. */
import { verifyCollectionEdition } from './collectionEditionProtocol';
import { createCollectionEditionDelivery, type CollectionEditionDeliveryControl, type CollectionEditionDeliveryPorts } from './collectionEditionDelivery';
import { grantCollectionDestination } from './collectionFilesystem';
import { collectionEditionDeliveryBinding, createCollectionArtifactDeliveryActions, type CollectionArtifactDeliveryActions } from './collectionArtifactDeliveryActions';
import type { CollectionEdition, CollectionEditionDestination, CollectionEditionWrite } from './collectionEditionTypes';

export interface CollectionEditionDeliverySummary {
  readonly status: 'complete' | 'partial' | 'cancelled' | 'interrupted';
  readonly requested: number;
  readonly eligible: number;
  /** Image entries whose exact bytes were checked in this request. */
  readonly written: number;
  readonly newlyWritten: number;
  readonly uncertain: number;
  readonly skipped: number;
  readonly unvisited: number;
  readonly remaining: number;
  readonly metadataWritten: number;
}
export interface CollectionEditionDestinationSummary { readonly destinationId: string; readonly folderName: string }
export interface CollectionEditionDeliveryActions extends CollectionArtifactDeliveryActions {
  chooseDestination(edition: CollectionEdition, control: CollectionEditionDeliveryControl): Promise<CollectionEditionDestinationSummary>;
  inspectDestination(edition: CollectionEdition): Promise<'unsupported' | 'missing' | PermissionState>;
  renewDestination(edition: CollectionEdition, control: CollectionEditionDeliveryControl): Promise<CollectionEditionDestinationSummary>;
  exportEdition(edition: CollectionEdition, control: CollectionEditionDeliveryControl): Promise<CollectionEditionDeliverySummary>;
  reconcileEdition(edition: CollectionEdition, control: CollectionEditionDeliveryControl): Promise<CollectionEditionDeliverySummary>;
  revoke(): void;
}
const key = (write: CollectionEditionWrite) => write.kind === 'artifact' ? `artifact:${write.memberId}` : write.kind;
const summary = (destination: CollectionEditionDestination) => ({ destinationId: destination.destinationId, folderName: destination.directoryName });

export function createCollectionEditionDeliveryActions(ports: CollectionEditionDeliveryPorts): CollectionEditionDeliveryActions {
  const { filesystem, store } = ports;
  const engine = createCollectionEditionDelivery(ports);
  let generation = 0;
  let busy = false;
  let active: { digest: string; access: string; destination: CollectionEditionDestination } | null = null;
  let inspected: { digest: string; access: string; destination: CollectionEditionDestination } | null = null;
  const live = (control: CollectionEditionDeliveryControl, epoch: number) => {
    try { return generation === epoch && !control.signal?.aborted && control.isCurrent(); } catch { return false; }
  };
  async function frozen(value: CollectionEdition): Promise<CollectionEdition> {
    const edition = await verifyCollectionEdition(value);
    if (!edition || edition.state !== 'frozen' || !await store.isCurrent(value)) throw new Error('edition-not-current-frozen');
    return value;
  }
  function begin() { if (busy) throw new Error('edition-delivery-busy'); busy = true; }
  const artifacts = createCollectionArtifactDeliveryActions(ports, { begin, end: () => { busy = false; } });
  async function currentDestination(edition: CollectionEdition, destination: CollectionEditionDestination, current: () => boolean) {
    const stored = await store.readDestination(edition);
    if (!current() || !await store.isCurrent(edition) || !stored || stored.destinationId !== destination.destinationId
      || stored.directoryName !== destination.directoryName || !await stored.handle.isSameEntry(destination.handle)
      || !current()) throw new Error('edition-destination-stale');
  }
  async function run(value: CollectionEdition, control: CollectionEditionDeliveryControl, reconcile: boolean): Promise<CollectionEditionDeliverySummary> {
    begin();
    const epoch = generation;
    const current = () => live(control, epoch);
    let requested = value.slots.length, eligible = 0, skipped = 0, visited = 0, newlyWritten = 0;
    let interrupted = false;
    const known = new Map<string, CollectionEditionWrite>();
    const verified = new Set<string>();
    try {
      try {
        const edition = await frozen(value);
        requested = edition.slots.length;
        const grant = active;
        if (!current() || !grant || grant.digest !== edition.contentDigest || grant.access !== collectionEditionDeliveryBinding(edition)) throw new Error('edition-export-grant-required');
        await currentDestination(edition, grant.destination, current);
        for (const row of await store.readWrites(edition)) {
          if (row.destinationId !== grant.destination.destinationId || row.directoryName !== grant.destination.directoryName || known.has(key(row))) throw new Error('edition-write-history-mismatch');
          known.set(key(row), row);
        }
        eligible = edition.slots.filter(slot => slot.artifact !== null).length;
        skipped = requested - eligible;
        for (let index = 0; index < edition.slots.length && current(); index += 1) {
          const slot = edition.slots[index]!;
          visited += 1;
          if (!slot.artifact) continue;
          const id = `artifact:${slot.memberId}`, prior = known.get(id);
          if (prior?.state !== 'written' && (prior && !reconcile || !prior && reconcile)) continue;
          const result = prior ? await engine.reconcile(edition, grant.destination, prior, current)
            : await engine.writeArtifact(edition, grant.destination, index, control, current);
          known.set(id, result);
          if (result.state === 'written') { verified.add(id); if (!prior) newlyWritten += 1; }
          await control.onProgress?.();
          if (result.state !== 'written') break;
        }
        // Sidecars describe the frozen selection and review evidence even when quality remains partial.
        if (current() && edition.slots.every(slot => verified.has(`artifact:${slot.memberId}`))) {
          for (const kind of ['manifest', 'review-ledger'] as const) {
            if (!current()) break;
            const prior = known.get(kind);
            if (prior?.state !== 'written' && (prior && !reconcile || !prior && reconcile)) continue;
            const result = prior ? await engine.reconcile(edition, grant.destination, prior, current)
              : await engine.writeSidecar(edition, grant.destination, kind, current);
            known.set(kind, result);
            if (result.state === 'written') verified.add(kind);
            await control.onProgress?.();
            if (result.state !== 'written') break;
          }
        }
      } catch { interrupted = true; }
      const images = [...known.values()].filter(row => row.kind === 'artifact');
      const written = [...verified].filter(id => id.startsWith('artifact:')).length;
      const uncertain = images.filter(row => row.state !== 'written').length;
      const metadataWritten = Number(verified.has('manifest')) + Number(verified.has('review-ledger'));
      return { status: !current() ? 'cancelled' : interrupted ? 'interrupted' : written === requested && metadataWritten === 2 ? 'complete' : 'partial',
        requested, eligible, written, newlyWritten, uncertain, skipped, unvisited: requested - visited, remaining: Math.max(0, requested - written - uncertain - skipped), metadataWritten };
    } finally { busy = false; }
  }
  return {
    ...artifacts,
    chooseDestination(value, control) {
      begin();
      generation += 1; active = null; inspected = null;
      const epoch = generation, current = () => live(control, epoch);
      let edition: CollectionEdition | null = null;
      const assertCurrent = async () => {
        if (!current()) throw new Error('edition-delivery-stopped');
        edition = await frozen(value);
        if ((await store.readWrites(edition)).length !== 0 || await store.readDestination(edition) !== null || !current()) throw new Error('edition-destination-already-selected');
      };
      // The picker runs within the explicit gesture; subsequent validation cannot publish a stale grant.
      return grantCollectionDestination(filesystem, value.fence, async record => {
        if (!edition || !current()) throw new Error('edition-delivery-stopped');
        await store.saveDestination(edition, { destinationId: record.destinationId, directoryName: record.folderName, handle: record.directory }, current);
      }, assertCurrent, ports.randomUUID).then(async record => {
        if (!edition || !current()) throw new Error('edition-delivery-stopped');
        const destination = { destinationId: record.destinationId, directoryName: record.folderName, handle: record.directory };
        await currentDestination(edition, destination, current);
        active = { digest: edition.contentDigest, access: collectionEditionDeliveryBinding(edition), destination }; inspected = active;
        return summary(destination);
      }).finally(() => { busy = false; });
    },
    async inspectDestination(value) {
      const edition = await frozen(value);
      const destination = await store.readDestination(edition);
      inspected = destination ? { digest: edition.contentDigest, access: collectionEditionDeliveryBinding(edition), destination } : null;
      if (!filesystem.supported) return 'unsupported';
      return destination ? filesystem.permission(destination.handle) : 'missing';
    },
    async renewDestination(value, control) {
      begin();
      generation += 1; active = null;
      const epoch = generation, current = () => live(control, epoch), cached = inspected;
      try {
        if (!cached || cached.digest !== value.contentDigest || cached.access !== collectionEditionDeliveryBinding(value) || !current()) throw new Error('edition-destination-inspection-required');
        // Native permission renewal precedes awaits that would lose the gesture.
        const permission = filesystem.requestPermission(cached.destination.handle);
        if (await permission !== 'granted') throw new Error('edition-destination-permission');
        const edition = await frozen(value);
        await currentDestination(edition, cached.destination, current);
        active = cached;
        return summary(cached.destination);
      } finally { busy = false; }
    },
    exportEdition: (edition, control) => run(edition, control, false),
    reconcileEdition: (edition, control) => run(edition, control, true),
    revoke() { generation += 1; active = null; inspected = null; artifacts.revokeArtifactDelivery(); },
  };
}
