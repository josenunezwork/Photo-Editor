import { readCollectionEditionPixels } from './collectionEditionPixels';
import { collectionEditionAccessFence } from './collectionEditionPersistence';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { decodeRgba8Png, isRgba8Png } from '@/lib/image/pngDecoder';
import { sameCollectionArtifactIdentity, parseCollectionArtifactIdentity } from './collectionEditionProtocol';
import { COLLECTION_EDITION_JSON_BUDGET } from './collectionEditionTypes';
import { readCollectionRevisionOrigin } from './collectionRevisionOrigin';
import { sameCollectionFence } from './collectionStoredRecords';
import type { CollectionArtifactIdentity, CollectionEdition } from './collectionEditionTypes';
import type { GeneralImageCollectionSnapshot } from './collectionStoreTypes';
import type { CollectionRevisionSourceInput, CollectionRevisionSourceLease, CollectionRevisionSourceRequest, CollectionRevisionSourceContext, IssueCollectionRevisionSourceResult } from './collectionRevisionSourceTypes';

const requests = new WeakMap<CollectionRevisionSourceRequest, { lease: CollectionRevisionSourceLease; consumed: boolean; bind: (signal: AbortSignal) => void; revoke: () => void }>();
const active = new WeakMap<object, Map<string, object>>();
const safeName = (name: string): boolean => !!name && name.length <= 240 && name !== '.' && name !== '..' && !/[\\/\u0000-\u001f]/.test(name);
const sameLifecycle = (a: CollectionEdition['fence'], b: CollectionEdition['fence']): boolean =>
  a.projectId === b.projectId && a.collectionId === b.collectionId && a.projectIncarnation === b.projectIncarnation
  && a.collectionEpoch === b.collectionEpoch && a.forgetEpoch === b.forgetEpoch && a.eraseEpoch === b.eraseEpoch;
const signature = (value: unknown): string => canonicalStableJson(value, COLLECTION_EDITION_JSON_BUDGET);
const optionalFile = async (read: () => Promise<File>): Promise<File | null> => { try { return await read(); } catch { return null; } };

/** Both encoded identity and straight RGBA identity are required; equivalent re-encodings are refused. */
export async function checkCollectionRevisionPng(blob: Blob, identity: CollectionArtifactIdentity, current: () => Promise<boolean>): Promise<Blob | null> {
  let bytes: Uint8Array<ArrayBuffer> | null = null, pixels: Uint8Array | null = null;
  try {
    if (!(blob instanceof Blob) || blob.size !== identity.pngBytes || blob.size > 32 * 1024 * 1024 || !await current()) return null;
    bytes = new Uint8Array(await blob.arrayBuffer());
    if (!await current() || bytes.byteLength !== identity.pngBytes || !isRgba8Png(bytes)) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(16) !== identity.width || view.getUint32(20) !== identity.height) return null;
    const digest = await sha256Bytes(bytes);
    if (!await current() || digest !== identity.pngDigest) return null;
    const decoded = await decodeRgba8Png(bytes); pixels = decoded.data;
    if (!await current() || decoded.width !== identity.width || decoded.height !== identity.height || pixels.length !== identity.width * identity.height * 4) return null;
    const pixelDigest = await digestGeneralImagePixelBytes(pixels);
    if (!await current() || pixelDigest !== identity.pixelDigest) return null;
    return new Blob([bytes], { type: 'image/png' });
  } catch { return null; }
  finally { bytes?.fill(0); pixels?.fill(0); }
}

/** One bounded full artifact is held per project/store; releasing bytes does not revoke an opened source context. */
export async function acquireCollectionRevisionArtifact(input: CollectionRevisionSourceInput): Promise<CollectionRevisionSourceLease | null> {
  const { editionStore, collectionStore, edition, memberId, signal, isCurrent: hostCurrent } = input;
  const projectId = edition.fence.projectId, slots = active.get(editionStore) ?? new Map<string, object>();
  active.set(editionStore, slots);
  if (slots.has(projectId)) return null;
  const reservation = {}; slots.set(projectId, reservation);
  let held: Blob | null = null, revoked = false, transferred = false;
  const drop = () => { held = null; signal.removeEventListener('abort', abort); if (slots.get(projectId) === reservation) slots.delete(projectId); };
  const abort = () => { revoked = true; drop(); };
  signal.addEventListener('abort', abort, { once: true });
  const live = () => { try { return !revoked && !signal.aborted && hostCurrent(); } catch { return false; } };
  try {
    const slot = edition.slots.find(row => row.memberId === memberId), artifact = slot?.artifact;
    const identity = artifact ? parseCollectionArtifactIdentity(artifact.identity) : null;
    const editionSignature = signature(edition);
    const accessFence = collectionEditionAccessFence(edition);
    let snapshot: GeneralImageCollectionSnapshot | null = null;
    let originCurrent: (() => Promise<boolean>) | null = null;
    const validateParent = async (): Promise<boolean> => {
      try {
        const freshAccess = collectionEditionAccessFence(edition);
        if (!accessFence || !freshAccess || !live() || !sameCollectionFence(freshAccess, accessFence)
          || signature(edition) !== editionSignature || !await editionStore.isCurrent(edition) || !live()) return false;
        const fresh = await collectionStore.read(projectId, edition.fence.collectionId);
        return live() && !!fresh && sameLifecycle(fresh.fence, edition.fence) && sameCollectionFence(fresh.fence, accessFence)
          && fresh.manifestDigest === edition.manifestDigest && (!snapshot || sameCollectionFence(fresh.fence, snapshot.fence)) && fresh.counts.active === 0;
      } catch { return false; }
    };
    const validate = async (): Promise<boolean> => {
      try { return await validateParent() && (!originCurrent || await originCurrent()) && live(); } catch { return false; }
    };
    if (!identity || !slot || !artifact || !live() || !await editionStore.isCurrent(edition)) return null;
    snapshot = await collectionStore.read(projectId, edition.fence.collectionId);
    if (!snapshot || !await validate()) return null;
    const member = snapshot.manifest.members.find(row => row.memberId === memberId);
    if (!member) return null;
    const context: CollectionRevisionSourceContext = Object.freeze({ projectId, collectionId: edition.fence.collectionId, memberId,
      edition, editionId: edition.editionId, editionRevision: edition.revision, editionDigest: edition.contentDigest,
      artifact: Object.freeze(identity), goal: snapshot.manifest.goal,
      visualRequirements: Object.freeze(snapshot.manifest.visualRequirements.map(row => Object.freeze({ ...row }))) });
    let png: Blob | null = input.reattached ?? null;
    if (!png) {
      try { png = await readCollectionEditionPixels(edition, identity); } catch { png = null; }
    }
    if (!await validate()) return null;
    if (!png && artifact.origin.kind !== 'individual-revision') {
      const collectionId = artifact.origin.kind === 'collection-revision' ? artifact.origin.collectionId : edition.fence.collectionId;
      const source = collectionId === snapshot.fence.collectionId ? snapshot : await collectionStore.read(projectId, collectionId);
      if (!await validate()) return null;
      if (source && source.fence.projectIncarnation === snapshot.fence.projectIncarnation
        && source.fence.forgetEpoch === snapshot.fence.forgetEpoch && source.fence.eraseEpoch === snapshot.fence.eraseEpoch && source.counts.active === 0) {
        const selected = await readCollectionRevisionOrigin(source, artifact, validateParent);
        if (!await validate()) return null;
        if (selected) {
          originCurrent = selected.validateCurrent;
          if (!await validate()) return null;
          png = selected.png;
          const intent = selected.delivery;
          if (!png && intent && safeName(intent.entryName)) {
            const destination = await collectionStore.readDestination(source.fence);
            if (!await validate()) return null;
            if (destination?.destinationId === intent.destinationId && destination.directoryName === intent.directoryName) {
              png = await optionalFile(async () => {
                const file = await destination.handle.getFileHandle(intent.entryName);
                if (!await validate()) throw new Error('Revision source is no longer current.');
                return file.getFile();
              });
              if (!await validate()) return null;
            }
          }
        }
      }
    }
    if (!png) {
      originCurrent = null;
      const writes = await editionStore.readWrites(edition);
      if (!await validate()) return null;
      const written = writes.find(row => row.kind === 'artifact' && row.memberId === memberId && row.state === 'written' && sameCollectionArtifactIdentity(row.artifact, identity) && row.observedDigest === identity.pngDigest && row.observedBytes === identity.pngBytes);
      if (written && safeName(written.entryName) && (written.groupDirectoryName === null || safeName(written.groupDirectoryName))) {
        const destination = await editionStore.readDestination(edition);
        if (!await validate()) return null;
        if (destination?.destinationId === written.destinationId && destination.directoryName === written.directoryName) {
          png = await optionalFile(async () => {
            const directory = written.groupDirectoryName ? await destination.handle.getDirectoryHandle(written.groupDirectoryName) : destination.handle;
            if (!await validate()) throw new Error('Revision source is no longer current.');
            const file = await directory.getFileHandle(written.entryName);
            if (!await validate()) throw new Error('Revision source is no longer current.');
            return file.getFile();
          });
          if (!await validate()) return null;
        }
      }
    }
    if (!png) {
      const writes = await editionStore.readArtifactWrites(edition, memberId);
      if (!await validate()) return null;
      const written = writes.find(row => row.kind === 'artifact' && row.editionId === edition.editionId && row.memberId === memberId
        && row.state === 'written' && sameCollectionArtifactIdentity(row.artifact, identity)
        && row.observedDigest === identity.pngDigest && row.observedBytes === identity.pngBytes);
      if (written && safeName(written.entryName) && (written.groupDirectoryName === null || safeName(written.groupDirectoryName))) {
        const destination = await editionStore.readArtifactDestination(edition);
        if (!await validate()) return null;
        if (destination?.destinationId === written.destinationId && destination.directoryName === written.directoryName) {
          png = await optionalFile(async () => {
            const directory = written.groupDirectoryName ? await destination.handle.getDirectoryHandle(written.groupDirectoryName) : destination.handle;
            if (!await validate()) throw new Error('Revision source is no longer current.');
            const file = await directory.getFileHandle(written.entryName);
            if (!await validate()) throw new Error('Revision source is no longer current.');
            return file.getFile();
          });
          if (!await validate()) return null;
        }
      }
    }
    if (!png) return null;
    held = await checkCollectionRevisionPng(png, identity, validate);
    png = null;
    if (!held || !await validate()) return null;
    transferred = true;
    return Object.freeze({ get pngBlob() { if (!held) throw new Error('Revision source bytes released.'); return held; },
      name: slot.label.slice(0, 240) || 'Collection revision', width: identity.width, height: identity.height,
      sourcePixelDigest: identity.pixelDigest, context, isCurrent: live,
      validateCurrent: async () => { const valid = await validate(); if (!valid) abort(); return valid; }, release: drop });
  } catch { return null; }
  finally { if (!transferred) { abort(); signal.removeEventListener('abort', abort); } }
}

export async function issueCollectionRevisionSourceRequest(input: CollectionRevisionSourceInput): Promise<IssueCollectionRevisionSourceResult> {
  const lease = await acquireCollectionRevisionArtifact(input);
  if (!lease) {
    let current = false; try { current = !input.signal.aborted && input.isCurrent(); } catch { /* A failed host check refuses the request. */ }
    return { status: current ? 'source-required' : 'refused' };
  }
  const request = Object.freeze({}) as CollectionRevisionSourceRequest;
  let revoked = false, consumerSignal: AbortSignal | null = null;
  const live = () => !revoked && !consumerSignal?.aborted && lease.isCurrent();
  const detach = () => consumerSignal?.removeEventListener('abort', revoke);
  const release = () => { detach(); lease.release(); };
  const revoke = () => { revoked = true; release(); };
  const guarded: CollectionRevisionSourceLease = Object.freeze({
    get pngBlob() { if (!live()) throw new Error('Revision source request revoked.'); return lease.pngBlob; },
    name: lease.name, width: lease.width, height: lease.height, sourcePixelDigest: lease.sourcePixelDigest, context: lease.context,
    isCurrent: live, validateCurrent: async () => live() && await lease.validateCurrent() && live(), release,
  });
  requests.set(request, { lease: guarded, consumed: false, bind: signal => {
    consumerSignal = signal; signal.addEventListener('abort', revoke, { once: true });
  }, revoke });
  return { status: 'ready', request };
}
export async function consumeCollectionRevisionSourceRequest(request: CollectionRevisionSourceRequest, signal: AbortSignal): Promise<CollectionRevisionSourceLease | null> {
  const record = requests.get(request);
  if (!record || record.consumed) return null;
  record.consumed = true;
  record.bind(signal);
  if (signal.aborted || !await record.lease.validateCurrent() || signal.aborted) { record.revoke(); return null; }
  return record.lease;
}
export function releaseCollectionRevisionSourceRequest(request: CollectionRevisionSourceRequest): void {
  const record = requests.get(request); if (record) { requests.delete(request); record.revoke(); }
}
