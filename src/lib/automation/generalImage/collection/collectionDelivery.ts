/**
 * Checked collection delivery through a device-only filesystem seam (ADR 0094).
 * The Library issues permits and durably binds each intent to its verified result.
 * Commit must atomically validate currentness, record observed bytes, and release
 * retained result pixels. A download request is never evidence of disk delivery.
 */
import { sha256Blob } from '@/lib/automation/core/digest';
import { digestGeneralImageCollectionResultIdentity, parseGeneralImageCollectionResultIdentity } from './collectionReceiptProtocol';
import type { GeneralImageCollectionDeliveryIntent, GeneralImageCollectionResultIdentity } from './collectionTypes';
import {
  validCollectionDestination, validCollectionOutputEntry,
  type CollectionDestinationBinding, type CollectionDestinationRecord, type CollectionFilesystem, type CollectionOutputEntry,
} from './collectionFilesystem';

export interface CollectionVerifiedDeliveryResult {
  readonly binding: CollectionDestinationBinding;
  readonly identity: GeneralImageCollectionResultIdentity;
  readonly png: Blob;
}

export type CollectionDeliveryIntent = GeneralImageCollectionDeliveryIntent;

export type CollectionDeliveryUncertainty = 'missing' | 'mismatched' | 'permission' | 'interrupted' | 'stale-or-stopped';

/**
 * Implemented by Library transactions, not callers supplying receipt-shaped data.
 * assertCurrent validates the issued permit, project incarnation, generation,
 * verified candidate/review, Stop state and destination grant on every call.
 * beginIntent reserves the destination/entry and refuses any existing attempt,
 * including concurrent callers and restored sessions, unless a new entry has explicit
 * reviewed retry authority. readIntent rejects an identity supplied by another job.
 */
export interface CollectionDeliveryStore<Permit> {
  readVerifiedResult(permit: Permit): Promise<CollectionVerifiedDeliveryResult>;
  assertCurrent(permit: Permit, destination: CollectionDestinationRecord | null): Promise<void>;
  beginIntent(permit: Permit, destination: CollectionDestinationRecord, entry: CollectionOutputEntry, result: CollectionVerifiedDeliveryResult): Promise<CollectionDeliveryIntent>;
  readIntent(permit: Permit, intentId: string): Promise<CollectionDeliveryIntent>;
  commitObservedWrite(permit: Permit, intent: CollectionDeliveryIntent, observedDigest: string): Promise<void>;
  markUncertain(permit: Permit, intent: CollectionDeliveryIntent, reason: CollectionDeliveryUncertainty): Promise<void>;
  recordHandoffRequested(permit: Permit): Promise<void>;
}

export type CollectionDeliveryOutcome =
  | { readonly status: 'written'; readonly intent: CollectionDeliveryIntent }
  | { readonly status: 'delivery-uncertain'; readonly intent: CollectionDeliveryIntent; readonly reason: CollectionDeliveryUncertainty };

const MAX_PNG_BYTES = 32 * 1024 * 1024;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function sameDestinationProject(a: CollectionDestinationBinding, b: CollectionDestinationBinding): boolean {
  return a.projectId === b.projectId && a.projectIncarnation === b.projectIncarnation && a.collectionId === b.collectionId;
}

function sameBinding(a: CollectionDestinationBinding, b: CollectionDestinationBinding): boolean {
  return sameDestinationProject(a, b) && a.generation === b.generation;
}

async function verifyResult(result: CollectionVerifiedDeliveryResult): Promise<void> {
  if (!parseGeneralImageCollectionResultIdentity(result.identity) || result.identity.collectionId !== result.binding.collectionId) {
    throw new Error('collection-delivery-result-identity-mismatch');
  }
  if (result.png.size < 8 || result.png.size > MAX_PNG_BYTES) {
    throw new Error('collection-invalid-delivery-png');
  }
  const signature = new Uint8Array(await result.png.slice(0, 8).arrayBuffer());
  if (!PNG_SIGNATURE.every((byte, index) => signature[index] === byte)
    || await sha256Blob(result.png) !== result.identity.candidatePngDigest) throw new Error('collection-delivery-digest-mismatch');
}

async function assertIntent(intent: CollectionDeliveryIntent, destination: CollectionDestinationRecord, result: CollectionVerifiedDeliveryResult): Promise<void> {
  if (!intent.intentId || intent.destinationId !== destination.destinationId || intent.directoryName !== destination.folderName
    || !validCollectionOutputEntry({ destinationId: intent.destinationId, fileName: intent.entryName }, destination.destinationId) || intent.candidatePngDigest !== result.identity.candidatePngDigest
    || intent.pngBytes !== result.png.size || intent.collectionId !== result.identity.collectionId
    || intent.memberId !== result.identity.memberId || intent.attemptId !== result.identity.attemptId
    || intent.resultDigest !== await digestGeneralImageCollectionResultIdentity(result.identity)) throw new Error('collection-delivery-intent-mismatch');
}

export function createCollectionDelivery<Permit>(filesystem: CollectionFilesystem, store: CollectionDeliveryStore<Permit>) {
  const activeDestinations = new Set<string>();

  async function checkCurrent(permit: Permit, destination: CollectionDestinationRecord): Promise<void> {
    await store.assertCurrent(permit, destination);
    if (await filesystem.permission(destination.directory) !== 'granted') throw new Error('collection-destination-permission');
    // Permission queries yield; Stop or deletion may occur while the browser answers.
    await store.assertCurrent(permit, destination);
  }

  async function uncertain(permit: Permit, intent: CollectionDeliveryIntent, reason: CollectionDeliveryUncertainty): Promise<CollectionDeliveryOutcome> {
    // If a project was deleted, this transaction must refuse to resurrect its row.
    // The already persisted intent still makes a surviving job uncertain on reload.
    await store.markUncertain(permit, intent, reason);
    return { status: 'delivery-uncertain', intent, reason };
  }

  async function observe(permit: Permit, destination: CollectionDestinationRecord, intent: CollectionDeliveryIntent): Promise<CollectionDeliveryOutcome> {
    try { await checkCurrent(permit, destination); }
    catch { return uncertain(permit, intent, 'stale-or-stopped'); }
    let file: File;
    try { file = await filesystem.readFile(destination.directory, intent.entryName); }
    catch (error) {
      return uncertain(permit, intent, error instanceof DOMException && error.name === 'NotFoundError' ? 'missing' : 'permission');
    }
    try {
      if (file.size !== intent.pngBytes || file.size > MAX_PNG_BYTES || await sha256Blob(file) !== intent.candidatePngDigest) {
        return uncertain(permit, intent, 'mismatched');
      }
    } catch { return uncertain(permit, intent, 'interrupted'); }
    try {
      await checkCurrent(permit, destination);
      await store.commitObservedWrite(permit, intent, intent.candidatePngDigest);
    } catch { return uncertain(permit, intent, 'stale-or-stopped'); }
    return { status: 'written', intent };
  }

  async function withDestination<T>(destination: CollectionDestinationRecord, work: () => Promise<T>): Promise<T> {
    if (!validCollectionDestination(destination)) throw new Error('collection-invalid-destination');
    if (activeDestinations.has(destination.destinationId)) throw new Error('collection-destination-busy');
    activeDestinations.add(destination.destinationId);
    try { return await work(); } finally { activeDestinations.delete(destination.destinationId); }
  }

  return {
    async write(permit: Permit, destination: CollectionDestinationRecord, entry: CollectionOutputEntry): Promise<CollectionDeliveryOutcome> {
      return withDestination(destination, async () => {
        if (!validCollectionOutputEntry(entry, destination.destinationId)) throw new Error('collection-invalid-output-entry');
        await checkCurrent(permit, destination);
        const result = await store.readVerifiedResult(permit);
        if (!sameBinding(result.binding, destination.binding)) throw new Error('collection-destination-binding-mismatch');
        await verifyResult(result);
        await checkCurrent(permit, destination);
        if (await filesystem.hasEntry(destination.directory, entry.fileName)) throw new Error('collection-output-exists');
        await checkCurrent(permit, destination);
        // The durable intent precedes both file creation and createWritable.
        const intent = await store.beginIntent(permit, destination, entry, result);
        await assertIntent(intent, destination, result);
        if (intent.entryName !== entry.fileName) throw new Error('collection-delivery-intent-mismatch');
        let stream: FileSystemWritableFileStream | undefined;
        try {
          await checkCurrent(permit, destination);
          if (await filesystem.hasEntry(destination.directory, entry.fileName)) return uncertain(permit, intent, 'interrupted');
          await checkCurrent(permit, destination);
          const file = await filesystem.createFile(destination.directory, entry.fileName);
          await checkCurrent(permit, destination);
          stream = await filesystem.openWritable(file);
          await checkCurrent(permit, destination);
          await stream.write(result.png);
          // close publishes the staged bytes; a stopped run aborts instead.
          await checkCurrent(permit, destination);
          await stream.close();
          stream = undefined;
        } catch {
          try { await stream?.abort?.(); } catch { /* A failed abort leaves the durable intent uncertain. */ }
          return uncertain(permit, intent, 'interrupted');
        }
        return observe(permit, destination, intent);
      });
    },

    /** A fresh reconciliation permit may observe an older generation's exact entry. */
    async reconcile(permit: Permit, destination: CollectionDestinationRecord, intentId: string): Promise<CollectionDeliveryOutcome> {
      return withDestination(destination, async () => {
        await checkCurrent(permit, destination);
        const result = await store.readVerifiedResult(permit);
        if (!sameDestinationProject(result.binding, destination.binding)) throw new Error('collection-destination-binding-mismatch');
        await verifyResult(result);
        const intent = await store.readIntent(permit, intentId);
        await assertIntent(intent, destination, result);
        return observe(permit, destination, intent);
      });
    },

    /** One explicitly requested result per handoff; retained bytes are not released. */
    async requestDownload(permit: Permit, handoff: (png: Blob) => void | Promise<void>): Promise<{ readonly status: 'handoff-requested' }> {
      await store.assertCurrent(permit, null);
      const result = await store.readVerifiedResult(permit);
      await verifyResult(result);
      await store.assertCurrent(permit, null);
      await store.recordHandoffRequested(permit);
      await store.assertCurrent(permit, null);
      await handoff(result.png);
      return { status: 'handoff-requested' };
    },
  };
}
