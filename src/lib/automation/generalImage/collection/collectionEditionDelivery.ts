/** Exact edition writes retain durable intent before creation; reconciliation never creates files. */
import { sha256Blob } from '@/lib/automation/core/digest';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { collectionEditionSidecarText, sameCollectionArtifactIdentity } from './collectionEditionProtocol';
import type { CollectionEdition, CollectionEditionDestination, CollectionEditionSlot, CollectionEditionStore, CollectionEditionWrite } from './collectionEditionTypes';
import type { CollectionFilesystem } from './collectionFilesystem';

export interface CollectionEditionArtifactLease {
  readonly png: Blob;
  isCurrent(): boolean | Promise<boolean>;
  release(): void;
}
export interface CollectionEditionDeliveryControl {
  readonly signal?: AbortSignal;
  readonly isCurrent: () => boolean;
  readonly onProgress?: () => void | Promise<void>;
}
export type CollectionEditionArtifactResolver = (edition: CollectionEdition, slot: CollectionEditionSlot,
  control: CollectionEditionDeliveryControl) => Promise<CollectionEditionArtifactLease | null>;
export interface CollectionEditionDeliveryPorts {
  readonly filesystem: CollectionFilesystem;
  readonly store: CollectionEditionStore;
  readonly resolveArtifact: CollectionEditionArtifactResolver;
  readonly randomUUID?: () => string;
  readonly releaseWrittenArtifact?: (edition: CollectionEdition, memberId: string, write: CollectionEditionWrite, stillAuthorized: () => boolean) => Promise<void>;
}
export function collectionEditionEntry(edition: CollectionEdition, index: number) {
  const slot = edition.slots[index];
  if (!slot) throw new Error('edition-slot-missing');
  return { groupDirectoryName: slot.groupId === null ? null : `group-${slot.groupId}`, entryName: `image-${String(index + 1).padStart(4, '0')}.png` };
}
const writeDigest = (write: CollectionEditionWrite) => write.kind === 'artifact' ? write.artifact.pngDigest : write.contentDigest;
const writeBytes = (write: CollectionEditionWrite) => write.kind === 'artifact' ? write.artifact.pngBytes : write.bytes;

async function verifyArtifactPixels(png: Blob, identity: NonNullable<CollectionEditionSlot['artifact']>['identity']) {
  if (png.size !== identity.pngBytes || await sha256Blob(png) !== identity.pngDigest) throw new Error('edition-artifact-mismatch');
  const encoded = new Uint8Array(await png.arrayBuffer());
  let pixels: Awaited<ReturnType<typeof decodeRgba8Png>>;
  try { pixels = await decodeRgba8Png(encoded); } finally { encoded.fill(0); }
  try {
    if (pixels.width !== identity.width || pixels.height !== identity.height || await digestGeneralImagePixelBytes(pixels.data) !== identity.pixelDigest) throw new Error('edition-pixels-mismatch');
  } finally { pixels.data.fill(0); }
}

export function createCollectionEditionDelivery(ports: CollectionEditionDeliveryPorts) {
  return createDelivery(ports, false);
}

/** Artifact receipts survive draft compaction; their original edition digest stays immutable. */
export function createCollectionArtifactDelivery(ports: CollectionEditionDeliveryPorts) {
  const store: CollectionEditionStore = { ...ports.store,
    readDestination: edition => ports.store.readArtifactDestination(edition),
    commitWrite: input => ports.store.commitArtifactWrite(input),
  };
  return createDelivery({ ...ports, store }, true);
}

function createDelivery(ports: CollectionEditionDeliveryPorts, artifactOnly: boolean) {
  const { filesystem, store } = ports;
  const randomUUID = ports.randomUUID ?? (() => crypto.randomUUID());

  async function check(edition: CollectionEdition, destination: CollectionEditionDestination, live: () => boolean) {
    if (!live() || !await store.isCurrent(edition)) throw new Error('edition-delivery-stopped');
    const saved = await store.readDestination(edition);
    if (!saved || saved.destinationId !== destination.destinationId || saved.directoryName !== destination.directoryName
      || !await saved.handle.isSameEntry(destination.handle) || await filesystem.permission(destination.handle) !== 'granted'
      || !live() || !await store.isCurrent(edition)) throw new Error('edition-destination-stale');
  }
  async function directory(destination: CollectionEditionDestination, write: CollectionEditionWrite, create: boolean) {
    if (write.destinationId !== destination.destinationId || write.directoryName !== destination.directoryName) throw new Error('edition-destination-mismatch');
    return write.groupDirectoryName === null ? destination.handle : destination.handle.getDirectoryHandle(write.groupDirectoryName, { create });
  }
  async function update(edition: CollectionEdition, write: CollectionEditionWrite, state: 'written' | 'uncertain', live: () => boolean) {
    return store.commitWrite({ edition, expectedRevision: write.revision, stillAuthorized: live,
      write: { ...write, revision: write.revision + 1, state, observedDigest: state === 'written' ? writeDigest(write) : null,
        observedBytes: state === 'written' ? writeBytes(write) : null } });
  }
  async function uncertain(edition: CollectionEdition, write: CollectionEditionWrite) {
    // A failed current observation never erases historical delivery evidence or authorizes a rewrite.
    try { return await update(edition, write, 'uncertain', () => true); }
    catch { return { ...write, state: 'uncertain' as const, observedDigest: null, observedBytes: null }; }
  }
  async function observe(edition: CollectionEdition, destination: CollectionEditionDestination, write: CollectionEditionWrite, live: () => boolean) {
    try {
      await check(edition, destination, live);
      const dir = await directory(destination, write, false);
      const file = await filesystem.readFile(dir, write.entryName);
      if (file.size !== writeBytes(write) || await sha256Blob(file) !== writeDigest(write)) throw new Error('edition-written-bytes-mismatch');
      if (write.kind === 'artifact') await verifyArtifactPixels(file, write.artifact);
      await check(edition, destination, live);
      return write.state === 'written' ? write : await update(edition, write, 'written', live);
    } catch { return uncertain(edition, write); }
  }
  async function write(edition: CollectionEdition, destination: CollectionEditionDestination, intent: CollectionEditionWrite, png: Blob,
    live: () => boolean, sourceCurrent: () => boolean | Promise<boolean>) {
    await check(edition, destination, live);
    if (!await sourceCurrent() || !live()) throw new Error('edition-artifact-stale');
    const persisted = await store.commitWrite({ edition, write: intent, expectedRevision: null, stillAuthorized: live });
    let stream: FileSystemWritableFileStream | undefined;
    try {
      await check(edition, destination, live);
      const dir = await directory(destination, persisted, true);
      if (await filesystem.hasEntry(dir, persisted.entryName)) throw new Error('edition-output-exists');
      await check(edition, destination, live);
      if (!await sourceCurrent() || !live()) throw new Error('edition-artifact-stale');
      const file = await filesystem.createFile(dir, persisted.entryName);
      await check(edition, destination, live);
      stream = await filesystem.openWritable(file);
      await check(edition, destination, live);
      await stream.write(png);
      await check(edition, destination, live);
      if (!await sourceCurrent() || !live()) throw new Error('edition-artifact-stale');
      await stream.close(); stream = undefined;
    } catch {
      try { await stream?.abort?.(); } catch { /* The durable intent retains uncertainty when abort fails. */ }
      return uncertain(edition, persisted);
    }
    return observe(edition, destination, persisted, live);
  }
  function base(edition: CollectionEdition, destination: CollectionEditionDestination) {
    return { schema: 'collection-edition-write-v1' as const, editionId: edition.editionId, editionDigest: edition.contentDigest,
      destinationId: destination.destinationId, directoryName: destination.directoryName, intentId: randomUUID(), revision: 1,
      state: 'write-intent' as const, observedDigest: null, observedBytes: null };
  }
  return {
    async writeArtifact(edition: CollectionEdition, destination: CollectionEditionDestination, index: number,
      control: CollectionEditionDeliveryControl, live: () => boolean): Promise<CollectionEditionWrite> {
      const slot = edition.slots[index];
      if (!slot?.artifact) throw new Error('edition-artifact-unavailable');
      const identity = slot.artifact.identity;
      const lease = await ports.resolveArtifact(edition, slot, control);
      if (!lease) throw new Error('edition-artifact-unavailable');
      try {
        if (!live() || !await lease.isCurrent()) throw new Error('edition-artifact-stale');
        await verifyArtifactPixels(lease.png, identity);
        if (!await lease.isCurrent() || !live()) throw new Error('edition-artifact-stale');
        const intent = base(edition, destination), entry = collectionEditionEntry(edition, index);
        return await write(edition, destination, { ...intent, ...entry,
          entryName: artifactOnly ? `image-${String(index + 1).padStart(4, '0')}-${intent.intentId}.png` : entry.entryName,
          kind: 'artifact', memberId: slot.memberId, artifact: identity },
          lease.png, live, () => lease.isCurrent());
      } finally { lease.release(); }
    },
    async writeSidecar(edition: CollectionEdition, destination: CollectionEditionDestination, kind: 'manifest' | 'review-ledger', live: () => boolean) {
      if (artifactOnly) throw new Error('edition-artifact-sidecar-forbidden');
      const blob = new Blob([collectionEditionSidecarText(edition, kind)], { type: 'application/json' });
      const contentDigest = await sha256Blob(blob);
      return write(edition, destination, { ...base(edition, destination), kind, contentDigest, bytes: blob.size,
        groupDirectoryName: null, entryName: `${kind}.json` }, blob, live, live);
    },
    async reconcile(edition: CollectionEdition, destination: CollectionEditionDestination, intent: CollectionEditionWrite, live: () => boolean) {
      if (intent.editionId !== edition.editionId || (!artifactOnly && intent.editionDigest !== edition.contentDigest)
        || artifactOnly && intent.kind !== 'artifact') throw new Error('edition-intent-mismatch');
      if (intent.kind === 'artifact') {
        const slot = edition.slots.find(value => value.memberId === intent.memberId);
        if (!slot?.artifact || !sameCollectionArtifactIdentity(slot.artifact.identity, intent.artifact)) throw new Error('edition-intent-artifact-mismatch');
      } else {
        const blob = new Blob([collectionEditionSidecarText(edition, intent.kind)]);
        if (blob.size !== intent.bytes || await sha256Blob(blob) !== intent.contentDigest) throw new Error('edition-intent-sidecar-mismatch');
      }
      return observe(edition, destination, intent, live);
    },
  };
}
