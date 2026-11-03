/**
 * Browser collection delivery actions. UI supplies an inspected snapshot and a
 * user gesture; Library-issued result/intent capabilities remain private here.
 * Reload inspects retained destinations without restoring write authority. A new
 * destination or permission-renewal gesture activates this instance's exact fence.
 */
import {
  digestGeneralImageCollectionResultIdentity, issueGeneralImageCollectionDeliveryIntent, issueGeneralImageCollectionDeliveryObservation,
} from './collectionProtocol';
import type {
  GeneralImageCollectionCheckedResult, GeneralImageCollectionDeliveryPermit, GeneralImageCollectionFence,
  GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort, GeneralImageCollectionWriteIntent,
} from './collectionStoreTypes';
import { createCollectionDelivery, type CollectionDeliveryOutcome, type CollectionDeliveryStore, type CollectionVerifiedDeliveryResult } from './collectionDelivery';
import {
  grantCollectionDestination, inspectCollectionDestination, planCollectionOutputEntry, renewCollectionDestinationPermission,
  type CollectionDestinationRecord, type CollectionFilesystem, type CollectionOutputEntry,
} from './collectionFilesystem';

export interface CollectionDeliverySelection { readonly memberId: string; readonly expectedRevision: number }
export interface CollectionDeliveryControl { readonly signal?: AbortSignal; readonly isCurrent: () => boolean; readonly onProgress?: () => void | Promise<void> }
export interface CollectionDeliveryDestinationSummary { readonly destinationId: string; readonly folderName: string }
declare const retryReviewBrand: unique symbol;
export interface CollectionDeliveryRetryReview { readonly [retryReviewBrand]: true; readonly fileName: string; readonly previousIntentId: string }
export interface CollectionDeliveryActionsOptions {
  readonly filesystem: CollectionFilesystem;
  readonly store: GeneralImageCollectionStorePort;
  readonly handoff: (png: Blob, fileName: string) => void | Promise<void>;
  readonly randomUUID?: () => string;
}
/** Counts describe this request, not prior writes or completion of image processing. */
export interface CollectionBatchDeliveryOutcome {
  readonly status: 'complete' | 'partial' | 'cancelled' | 'interrupted';
  readonly requested: number;
  readonly eligible: number;
  readonly written: number;
  readonly uncertain: number;
  readonly skipped: number;
  /** Members whose eligibility was not inspected before interruption. */
  readonly unvisited: number;
  /** Requested members without a write outcome, excluding known ineligible members. */
  readonly remaining: number;
}
export interface CollectionDeliveryActions {
  chooseDestination(snapshot: GeneralImageCollectionSnapshot): Promise<CollectionDeliveryDestinationSummary>;
  renewDestination(snapshot: GeneralImageCollectionSnapshot): Promise<CollectionDeliveryDestinationSummary>;
  inspectDestination(snapshot: GeneralImageCollectionSnapshot): Promise<'unsupported' | 'missing' | PermissionState>;
  canDeliver(snapshot: GeneralImageCollectionSnapshot): Promise<boolean>;
  deliverRetained(snapshot: GeneralImageCollectionSnapshot, selection: CollectionDeliverySelection, control: CollectionDeliveryControl): Promise<CollectionDeliveryOutcome>;
  deliverAvailable(snapshot: GeneralImageCollectionSnapshot, control: CollectionDeliveryControl): Promise<CollectionBatchDeliveryOutcome>;
  prepareRetry(snapshot: GeneralImageCollectionSnapshot, selection: CollectionDeliverySelection, expectedIntentId: string): CollectionDeliveryRetryReview;
  retryUncertain(snapshot: GeneralImageCollectionSnapshot, selection: CollectionDeliverySelection, review: CollectionDeliveryRetryReview, control: CollectionDeliveryControl): Promise<CollectionDeliveryOutcome>;
  reconcile(snapshot: GeneralImageCollectionSnapshot, selection: CollectionDeliverySelection, control: CollectionDeliveryControl): Promise<CollectionDeliveryOutcome>;
  requestDownload(snapshot: GeneralImageCollectionSnapshot, selection: CollectionDeliverySelection, control: CollectionDeliveryControl): Promise<{ readonly status: 'handoff-requested' }>;
  revoke(): void;
}

function sameFence(a: GeneralImageCollectionFence, b: GeneralImageCollectionFence): boolean {
  return a.projectId === b.projectId && a.projectIncarnation === b.projectIncarnation && a.collectionId === b.collectionId
    && a.generation === b.generation && a.collectionEpoch === b.collectionEpoch && a.forgetEpoch === b.forgetEpoch && a.eraseEpoch === b.eraseEpoch;
}

export function createCollectionDeliveryActions(options: CollectionDeliveryActionsOptions): CollectionDeliveryActions {
  const { filesystem, store } = options;
  const randomUUID = options.randomUUID ?? (() => crypto.randomUUID());
  let activeDestination: { readonly fence: GeneralImageCollectionFence; readonly record: CollectionDestinationRecord } | null = null;
  let inspectedDestination: { readonly fence: GeneralImageCollectionFence; readonly record: CollectionDestinationRecord } | null = null;
  let pendingRetry: { readonly review: CollectionDeliveryRetryReview; readonly fence: GeneralImageCollectionFence; readonly selection: CollectionDeliverySelection; readonly entry: CollectionOutputEntry } | null = null;
  let operationGeneration = 0;
  let busy = false;
  let batchOwner: object | null = null;

  async function assertSnapshot(snapshot: GeneralImageCollectionSnapshot): Promise<void> {
    const current = await store.read(snapshot.fence.projectId, snapshot.fence.collectionId);
    if (!current || !sameFence(snapshot.fence, current.fence)) throw new Error('collection-delivery-stale');
  }

  async function destinationFor(snapshot: GeneralImageCollectionSnapshot): Promise<CollectionDestinationRecord | null> {
    const saved = await store.readDestination(snapshot.fence);
    return saved ? { binding: snapshot.fence, destinationId: saved.destinationId, folderName: saved.directoryName, directory: saved.handle } : null;
  }

  function summary(record: CollectionDestinationRecord): CollectionDeliveryDestinationSummary {
    return { destinationId: record.destinationId, folderName: record.folderName };
  }

  function authorized(control: CollectionDeliveryControl, generation: number): boolean {
    return generation === operationGeneration && !control.signal?.aborted && control.isCurrent();
  }

  async function checkedResult(snapshot: GeneralImageCollectionSnapshot, selection: CollectionDeliverySelection): Promise<GeneralImageCollectionCheckedResult> {
    const result = await store.readResult({ fence: snapshot.fence, ...selection });
    if (!result || !await store.isResultCurrent(result)) throw new Error('collection-delivery-result-stale');
    return result;
  }

  async function operation(
    snapshot: GeneralImageCollectionSnapshot,
    selection: CollectionDeliverySelection,
    control: CollectionDeliveryControl,
    work: (result: GeneralImageCollectionCheckedResult, port: CollectionDeliveryStore<object>, token: object, recoveryIntentId: string | null) => Promise<CollectionDeliveryOutcome | { readonly status: 'handoff-requested' }>,
    recovery = false,
    retryIntentId?: string,
    owner?: object,
  ): Promise<CollectionDeliveryOutcome | { readonly status: 'handoff-requested' }> {
    if (busy || batchOwner !== null && batchOwner !== owner) throw new Error('collection-delivery-busy');
    busy = true;
    const generation = operationGeneration;
    const stillAuthorized = () => authorized(control, generation);
    let permit: GeneralImageCollectionDeliveryPermit | null = null;
    let writeIntent: GeneralImageCollectionWriteIntent | null = null;
    let handoffRecorded = false;
    const token = Object.freeze({});
    try {
      if (!stillAuthorized()) throw new Error('collection-delivery-stopped');
      await assertSnapshot(snapshot);
      const result = await checkedResult(snapshot, selection);
      if (recovery) {
        writeIntent = await store.readWriteIntent(snapshot.fence, selection.memberId);
        if (!writeIntent) throw new Error('collection-delivery-intent-missing');
      } else {
        permit = retryIntentId === undefined ? await store.issueDeliveryPermit(result)
          : await store.issueReviewedDeliveryRetryPermit(result, retryIntentId);
        if (!permit) throw new Error('collection-delivery-permit-refused');
      }
      const verified: CollectionVerifiedDeliveryResult = { binding: result.fence, identity: result.identity, png: result.png };
      const port: CollectionDeliveryStore<object> = {
        async readVerifiedResult(issued) {
          if (issued !== token) throw new Error('collection-delivery-invalid-token');
          return verified;
        },
        async assertCurrent(issued, destination) {
          if (issued !== token || !stillAuthorized()) throw new Error('collection-delivery-stopped');
          if (destination) {
            const saved = await destinationFor(snapshot);
            if (!saved || saved.destinationId !== destination.destinationId || saved.folderName !== destination.folderName
              || !await saved.directory.isSameEntry(destination.directory)) throw new Error('collection-delivery-destination-stale');
          }
          if (writeIntent) {
            if (!await store.isWriteIntentCurrent(writeIntent)) throw new Error('collection-delivery-intent-stale');
          } else if (handoffRecorded) {
            await assertSnapshot(snapshot);
          } else if (!await store.isResultCurrent(result)) throw new Error('collection-delivery-result-stale');
          if (!stillAuthorized()) throw new Error('collection-delivery-stopped');
        },
        async beginIntent(issued, destination, entry) {
          if (issued !== token || !permit || recovery || !stillAuthorized()) throw new Error('collection-delivery-permit-refused');
          const intent = issueGeneralImageCollectionDeliveryIntent({
            collectionId: result.identity.collectionId, memberId: result.memberId, attemptId: result.identity.attemptId,
            resultDigest: await digestGeneralImageCollectionResultIdentity(result.identity), destinationId: destination.destinationId,
            directoryName: destination.folderName, entryName: entry.fileName, candidatePngDigest: result.identity.candidatePngDigest,
            pngBytes: result.png.size, intentId: randomUUID(),
          });
          if (!intent) throw new Error('collection-delivery-invalid-intent');
          writeIntent = await store.beginWriteIntent(permit, intent, stillAuthorized);
          permit = null;
          return writeIntent.intent;
        },
        async readIntent(issued, intentId) {
          if (issued !== token || !recovery || !writeIntent || writeIntent.intent.intentId !== intentId) throw new Error('collection-delivery-intent-stale');
          return writeIntent.intent;
        },
        async commitObservedWrite(issued, intent, observedDigest) {
          if (issued !== token || !writeIntent || writeIntent.intent.intentId !== intent.intentId || !stillAuthorized()) throw new Error('collection-delivery-intent-stale');
          const observation = issueGeneralImageCollectionDeliveryObservation({ intent, observedPngDigest: observedDigest, observedBytes: intent.pngBytes });
          if (!observation) throw new Error('collection-delivery-invalid-observation');
          await store.verifyWritten(writeIntent, observation, stillAuthorized);
        },
        async markUncertain(issued, intent, reason) {
          if (issued !== token || !writeIntent || writeIntent.intent.intentId !== intent.intentId) throw new Error('collection-delivery-intent-stale');
          await store.markDeliveryUncertain(writeIntent, reason);
        },
        async recordHandoffRequested(issued) {
          if (issued !== token || !permit || !stillAuthorized()) throw new Error('collection-delivery-permit-refused');
          await store.recordHandoff(permit, stillAuthorized);
          permit = null; handoffRecorded = true;
        },
      };
      return await work(result, port, token, writeIntent?.intent.intentId ?? null);
    } finally { busy = false; }
  }

  async function deliverRetained(snapshot: GeneralImageCollectionSnapshot, selection: CollectionDeliverySelection, control: CollectionDeliveryControl, owner?: object): Promise<CollectionDeliveryOutcome> {
    const destination = activeDestination;
    if (!destination || !sameFence(destination.fence, snapshot.fence)) throw new Error('collection-delivery-destination-required');
    const outcome = await operation(snapshot, selection, control, async (_result, port, token) => {
      const member = snapshot.manifest.members.find(value => value.memberId === selection.memberId);
      if (!member || member.kind !== 'image') throw new Error('collection-delivery-member-missing');
      const entry = planCollectionOutputEntry(destination.record.destinationId, member.index + 1, randomUUID);
      return createCollectionDelivery(filesystem, port).write(token, destination.record, entry);
    }, false, undefined, owner);
    if (outcome.status === 'handoff-requested') throw new Error('collection-delivery-outcome-mismatch');
    return outcome;
  }
  return {
    chooseDestination(snapshot) {
      if (busy || batchOwner !== null) return Promise.reject(new Error('collection-delivery-busy'));
      busy = true;
      operationGeneration += 1; activeDestination = null; pendingRetry = null;
      const generation = operationGeneration;
      const assertCurrent = async () => {
        if (generation !== operationGeneration) throw new Error('collection-delivery-stopped');
        await assertSnapshot(snapshot);
        if (generation !== operationGeneration) throw new Error('collection-delivery-stopped');
      };
      // grantCollectionDestination invokes the picker before its first await.
      return grantCollectionDestination(filesystem, snapshot.fence, async record => {
        await store.saveDestination(snapshot.fence, { destinationId: record.destinationId, directoryName: record.folderName, handle: record.directory });
      }, assertCurrent, randomUUID).then(async record => {
        await assertCurrent();
        activeDestination = { fence: snapshot.fence, record };
        inspectedDestination = activeDestination;
        return summary(record);
      }).finally(() => { busy = false; });
    },
    async renewDestination(snapshot) {
      if (busy || batchOwner !== null) throw new Error('collection-delivery-busy');
      const cached = inspectedDestination;
      if (!cached || !sameFence(cached.fence, snapshot.fence)) throw new Error('collection-delivery-inspection-required');
      busy = true;
      operationGeneration += 1; activeDestination = null; pendingRetry = null;
      const generation = operationGeneration;
      try {
        // Invoke the native permission request in the gesture, before awaiting storage.
        const permission = renewCollectionDestinationPermission(filesystem, cached.record);
        if (await permission !== 'granted') throw new Error('collection-destination-permission');
        await assertSnapshot(snapshot);
        if (generation !== operationGeneration) throw new Error('collection-delivery-stopped');
        activeDestination = cached;
        return summary(cached.record);
      } finally { busy = false; }
    },
    async inspectDestination(snapshot) {
      await assertSnapshot(snapshot);
      const record = await destinationFor(snapshot);
      inspectedDestination = record ? { fence: snapshot.fence, record } : null;
      return inspectCollectionDestination(filesystem, record);
    },
    async canDeliver(snapshot) {
      const active = activeDestination;
      const generation = operationGeneration;
      if (!active || !sameFence(active.fence, snapshot.fence)) return false;
      try {
        await assertSnapshot(snapshot);
        const saved = await destinationFor(snapshot);
        if (!saved || saved.destinationId !== active.record.destinationId || saved.folderName !== active.record.folderName
          || !await saved.directory.isSameEntry(active.record.directory)) return false;
        const granted = await inspectCollectionDestination(filesystem, active.record) === 'granted';
        return granted && generation === operationGeneration && active === activeDestination;
      } catch { return false; }
    },
    deliverRetained,
    async deliverAvailable(snapshot, control) {
      if (busy || batchOwner !== null) throw new Error('collection-delivery-busy');
      const owner = Object.freeze({});
      const generation = operationGeneration;
      batchOwner = owner;
      const members = snapshot.manifest.members.map(member => ({ memberId: member.memberId, index: member.index }));
      const selected: CollectionDeliverySelection[] = [];
      let written = 0; let uncertain = 0; let skipped = 0; let visited = 0;
      let interrupted = false;
      const live = () => { try { return authorized(control, generation); } catch { return false; } };
      try {
        try {
          if (!activeDestination || !sameFence(activeDestination.fence, snapshot.fence)) throw new Error('collection-delivery-destination-required');
          // Inspect the exact requested set before writes change row revisions.
          for (let offset = 0; offset < members.length && live(); offset += 25) {
            await assertSnapshot(snapshot);
            const page = await store.readPage({ fence: snapshot.fence, offset, limit: 25 });
            if (!live()) break;
            const expected = members.slice(offset, offset + 25);
            if (page.length !== expected.length || page.some((item, index) => item.memberId !== expected[index]?.memberId
              || item.member.index !== expected[index]?.index || item.member.memberId !== item.memberId)) throw new Error('collection-delivery-page-mismatch');
            for (const item of page) {
              visited += 1;
              if (item.executionState !== 'ready' || item.result === null
                || item.deliveryState !== 'awaiting-destination' && item.deliveryState !== 'handoff-requested') { skipped += 1; continue; }
              selected.push({ memberId: item.memberId, expectedRevision: item.revision });
            }
          }
          if (visited === members.length) {
            for (const selection of selected) {
              if (!live()) break;
              const outcome = await deliverRetained(snapshot, selection, control, owner);
              if (outcome.status === 'written') written += 1; else uncertain += 1;
              await control.onProgress?.();
            }
          }
        } catch { interrupted = true; }
        const status = !live() ? 'cancelled' : interrupted ? 'interrupted' : written === members.length ? 'complete' : 'partial';
        return { status, requested: members.length, eligible: selected.length, written, uncertain, skipped,
          unvisited: members.length - visited, remaining: members.length - skipped - written - uncertain };
      } finally { if (batchOwner === owner) batchOwner = null; }
    },
    prepareRetry(snapshot, selection, expectedIntentId) {
      const destination = activeDestination;
      if (!destination || !sameFence(destination.fence, snapshot.fence)) throw new Error('collection-delivery-destination-required');
      const member = snapshot.manifest.members.find(value => value.memberId === selection.memberId);
      if (!member || member.kind !== 'image' || !expectedIntentId) throw new Error('collection-delivery-intent-missing');
      const entry = planCollectionOutputEntry(destination.record.destinationId, member.index + 1, randomUUID);
      const review = Object.freeze({ fileName: entry.fileName, previousIntentId: expectedIntentId }) as CollectionDeliveryRetryReview;
      pendingRetry = { review, fence: snapshot.fence, selection: { ...selection }, entry };
      return review;
    },
    async retryUncertain(snapshot, selection, review, control) {
      const pending = pendingRetry;
      const destination = activeDestination;
      if (!pending || pending.review !== review || !sameFence(pending.fence, snapshot.fence)
        || pending.selection.memberId !== selection.memberId || pending.selection.expectedRevision !== selection.expectedRevision
        || !destination || destination.record.destinationId !== pending.entry.destinationId) throw new Error('collection-delivery-retry-review-required');
      pendingRetry = null;
      const outcome = await operation(snapshot, selection, control, async (_result, port, token) => {
        return createCollectionDelivery(filesystem, port).write(token, destination.record, pending.entry);
      }, false, review.previousIntentId);
      if (outcome.status === 'handoff-requested') throw new Error('collection-delivery-outcome-mismatch');
      return outcome;
    },
    async reconcile(snapshot, selection, control) {
      const destination = await destinationFor(snapshot);
      if (!destination) throw new Error('collection-delivery-destination-missing');
      const outcome = await operation(snapshot, selection, control, async (_result, port, token, intentId) => {
        if (!intentId) throw new Error('collection-delivery-intent-missing');
        return createCollectionDelivery(filesystem, port).reconcile(token, destination, intentId);
      }, true);
      if (outcome.status === 'handoff-requested') throw new Error('collection-delivery-outcome-mismatch');
      return outcome;
    },
    async requestDownload(snapshot, selection, control) {
      const outcome = await operation(snapshot, selection, control, async (_result, port, token) => {
        const member = snapshot.manifest.members.find(value => value.memberId === selection.memberId);
        if (!member || member.kind !== 'image') throw new Error('collection-delivery-member-missing');
        const entry = planCollectionOutputEntry(randomUUID(), member.index + 1, randomUUID);
        return createCollectionDelivery(filesystem, port).requestDownload(token, png => options.handoff(png, entry.fileName));
      });
      if (outcome.status !== 'handoff-requested') throw new Error('collection-delivery-outcome-mismatch');
      return outcome;
    },
    revoke() { operationGeneration += 1; activeDestination = null; inspectedDestination = null; pendingRetry = null; },
  };
}
