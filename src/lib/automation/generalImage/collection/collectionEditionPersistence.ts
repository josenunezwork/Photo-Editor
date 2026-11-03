/** Immutable edition metadata shares Library quota and deletion fences; reads restore no authority. */
import { isRecord } from '@/lib/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { runImageCollectionTransaction } from '@/lib/library/libraryDb';
import type { ImageCollectionTransaction } from '@/lib/library/imageCollectionTransactions';
import { collectionSourceKey, collectionForgetKey, IMAGE_COLLECTION_ERASE_ID, imageCollectionUsage,
  isOpaqueImageCollectionHandle, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { collectionEpoch, collectionRowsFor, readStoredCollectionHeader, sameCollectionFence, validCollectionFence } from './collectionStoredRecords';
import { collectionId, COLLECTION_JSON_BUDGET } from './collectionGuards';
import { collectionEditionSidecarText, parseCollectionEdition, parseCollectionEditionWrite, parseCollectionEditionTaskLink, parseCollectionEditionSubsetLink,
  sameCollectionArtifactIdentity, verifyCollectionEdition } from './collectionEditionProtocol';
import { COLLECTION_EDITION_LIMITS, type CollectionEdition, type CollectionEditionStore, type CollectionEditionWrite,
  type CollectionEditionDestination, type CollectionEditionTaskLink, type CollectionEditionSubsetLink } from './collectionEditionTypes';
import type { GeneralImageCollectionFence } from './collectionStoreTypes';

const TAG = 'collection-edition-record-v1';
const key = (f: GeneralImageCollectionFence, suffix: string) => collectionSourceKey(f.projectId, f.collectionId, `$edition:${suffix}`);
const json = (v: unknown) => canonicalStableJson(v, COLLECTION_JSON_BUDGET);
function immutable<T>(value: T): T {
  const freeze = (v: unknown): void => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.values(v).forEach(freeze); Object.freeze(v); } };
  const clone = structuredClone(value); freeze(clone); return clone;
}
function authorized(check: () => boolean): void { if (typeof check !== 'function' || !check()) throw new Error('Edition action is no longer current.'); }
function state(view: ImageCollectionTransaction, fence: GeneralImageCollectionFence) {
  if (!validCollectionFence(fence) || view.incarnation !== fence.projectIncarnation
    || collectionEpoch(view.rows.headers, collectionForgetKey(fence.projectId)) !== fence.forgetEpoch
    || collectionEpoch(view.rows.headers, IMAGE_COLLECTION_ERASE_ID) !== fence.eraseEpoch) throw new Error('Stale edition project lifecycle.');
  const header = readStoredCollectionHeader(view.rows, fence.projectId, fence.collectionId);
  if (!header || !sameCollectionFence(header.fence, fence)) throw new Error('Stale edition collection lifecycle.');
  return header;
}
function ownedRows(view: ImageCollectionTransaction, fence: GeneralImageCollectionFence): readonly Record<string, unknown>[] {
  const own = collectionRowsFor(view.rows, fence.projectId, fence.collectionId).sources;
  const prefix = JSON.stringify(['image-collection-source', fence.projectId, fence.collectionId]).slice(0, -1) + ',"$edition:';
  return own.filter(row => isRecord(row) && typeof row.id === 'string' && row.id.startsWith(prefix)).map(row => {
    if (!isRecord(row) || row.storageVersion !== 1 || !isRecord(row.data) || row.data.tag !== TAG) throw new Error('Corrupt edition envelope.');
    return row;
  });
}
function editions(rows: readonly Record<string, unknown>[], fence: GeneralImageCollectionFence): CollectionEdition[] {
  return rows.filter(row => isRecord(row.data) && row.data.kind === 'edition').map(row => {
    const data = row.data as Record<string, unknown>, edition = parseCollectionEdition(data.value);
    if (!edition || row.handle !== null || row.id !== key(fence, `revision:${edition.editionId}:${edition.revision}`)
      || edition.fence.projectId !== fence.projectId || edition.fence.projectIncarnation !== fence.projectIncarnation
      || edition.fence.collectionId !== fence.collectionId || edition.fence.collectionEpoch !== fence.collectionEpoch
      || edition.fence.forgetEpoch !== fence.forgetEpoch || edition.fence.eraseEpoch !== fence.eraseEpoch) throw new Error('Corrupt edition identity.');
    return edition;
  });
}
const latest = (all: readonly CollectionEdition[], id: string) => all.filter(e => e.editionId === id).sort((a, b) => b.revision - a.revision)[0] ?? null;
function requireEdition(all: readonly CollectionEdition[], edition: CollectionEdition): void {
  const current = latest(all, edition.editionId);
  if (!current || current.contentDigest !== edition.contentDigest || json(current) !== json(edition)) throw new Error('Stale edition selection.');
}
function envelope(fence: GeneralImageCollectionFence, suffix: string, kind: string, value: unknown, handle: FileSystemHandle | null = null) {
  return { id: key(fence, suffix), storageVersion: 1, handle, data: { tag: TAG, kind, value } };
}
function put(view: ImageCollectionTransaction, row: ReturnType<typeof envelope>, remove: readonly string[] = []): void {
  const rows: ImageCollectionRows = { ...view.rows, sources: [...view.rows.sources.filter(old => !isRecord(old) || old.id !== row.id && !remove.includes(String(old.id))), row] };
  imageCollectionUsage(rows);
  for (const id of remove) view.stores.sources.delete(id);
  view.stores.sources.put(row);
}
function writes(rows: readonly Record<string, unknown>[], edition: CollectionEdition): CollectionEditionWrite[] {
  return rows.filter(row => isRecord(row.data) && row.data.kind === 'write' && isRecord(row.data.value) && row.data.value.editionId === edition.editionId).map(row => {
    const parsed = parseCollectionEditionWrite((row.data as Record<string, unknown>).value);
    if (!parsed || row.handle !== null || parsed.editionDigest !== edition.contentDigest || row.id !== key(edition.fence, `write:${edition.editionId}:${parsed.intentId}`)) throw new Error('Corrupt edition write.');
    return parsed;
  });
}
function destination(rows: readonly Record<string, unknown>[], edition: CollectionEdition): CollectionEditionDestination | null {
  const row = rows.find(row => row.id === key(edition.fence, `destination:${edition.editionId}`));
  if (!row) return null;
  const data = row.data as Record<string, unknown>, value = data.value;
  if (data.kind !== 'destination' || !isRecord(value) || value.editionDigest !== edition.contentDigest || !collectionId(value.destinationId)
    || typeof value.directoryName !== 'string' || !value.directoryName || value.directoryName.length > 180 || /[\\/\u0000-\u001f]/.test(value.directoryName)
    || value.directoryName === '.' || value.directoryName === '..' || !isOpaqueImageCollectionHandle(row.handle) || row.handle.kind !== 'directory') throw new Error('Corrupt edition destination.');
  return { destinationId: value.destinationId, directoryName: value.directoryName, handle: row.handle as FileSystemDirectoryHandle };
}
function taskLinks(rows: readonly Record<string, unknown>[], edition: CollectionEdition): CollectionEditionTaskLink[] {
  return rows.filter(row => isRecord(row.data) && row.data.kind === 'task-link' && isRecord(row.data.value) && row.data.value.editionDigest === edition.contentDigest).map(row => {
    const link = parseCollectionEditionTaskLink((row.data as Record<string, unknown>).value);
    if (!link || row.handle !== null || row.id !== key(edition.fence, `task:${edition.editionId}:${edition.contentDigest}:${link.linkId}`)) throw new Error('Corrupt edition task link.');
    return link;
  });
}

function subsetLinks(rows: readonly Record<string, unknown>[], edition: CollectionEdition): CollectionEditionSubsetLink[] {
  return rows.filter(row => isRecord(row.data) && row.data.kind === 'subset-link' && isRecord(row.data.value) && row.data.value.editionDigest === edition.contentDigest).map(row => {
    const link = parseCollectionEditionSubsetLink((row.data as Record<string, unknown>).value);
    if (!link || row.handle !== null || row.id !== key(edition.fence, `subset:${edition.editionId}:${edition.contentDigest}:${link.linkId}`)) throw new Error('Corrupt edition subset link.');
    return link;
  });
}
function draftPruning(rows: readonly Record<string, unknown>[], all: readonly CollectionEdition[], next: CollectionEdition): string[] {
  return all.filter(old => old.editionId === next.editionId && old.state === 'draft'
    && !all.some(e => e.editionId !== old.editionId && e.parentEditionDigest === old.contentDigest)
    && !taskLinks(rows, old).some(link => link.status !== 'published')
    && !subsetLinks(rows, old).some(link => link.status !== 'merged')).map(old => key(next.fence, `revision:${old.editionId}:${old.revision}`));
}

export function createCollectionEditionStore(): CollectionEditionStore {
  async function load(fence: GeneralImageCollectionFence) {
    const read = () => runImageCollectionTransaction(fence.projectId, 'readonly', view => {
      const header = state(view, fence), rows = ownedRows(view, fence), all = editions(rows, fence);
      return { header, rows, all, signature: json(rows.map(row => ({ ...row, handle: null }))) };
    });
    const initial = await read();
    for (const edition of initial.all) if (!await verifyCollectionEdition(edition)) throw new Error('Corrupt edition digest.');
    const fresh = await read(); if (fresh.signature !== initial.signature) throw new Error('Edition changed during read.');
    return fresh;
  }
  async function mutate<T>(edition: CollectionEdition, check: () => boolean, work: (view: ImageCollectionTransaction, rows: readonly Record<string, unknown>[], all: readonly CollectionEdition[]) => T): Promise<T> {
    authorized(check); const loaded = await load(edition.fence); authorized(check);
    return runImageCollectionTransaction(edition.fence.projectId, 'readwrite', view => {
      state(view, edition.fence); authorized(check);
      const rows = ownedRows(view, edition.fence);
      if (json(rows.map(row => ({ ...row, handle: null }))) !== loaded.signature) throw new Error('Edition changed during transaction.');
      return work(view, rows, editions(rows, edition.fence));
    });
  }
  return {
    async list(fence) {
      const loaded = await load({ ...fence });
      return immutable([...new Set(loaded.all.map(e => e.editionId))].map(id => latest(loaded.all, id)!));
    },
    async read(fence, editionId, revision) {
      if (!collectionId(editionId)) throw new Error('Invalid edition identifier.');
      const loaded = await load({ ...fence });
      return immutable(revision === undefined ? latest(loaded.all, editionId) : loaded.all.find(e => e.editionId === editionId && e.revision === revision) ?? null);
    },
    async isCurrent(value) {
      try { const edition = parseCollectionEdition(value); if (!edition) return false; const loaded = await load(edition.fence); requireEdition(loaded.all, edition); return true; } catch { return false; }
    },
    async commit(input) {
      const pending = parseCollectionEdition(input.edition), expected = input.expected ? { ...input.expected } : null;
      const expectedCollectionRevision = input.expectedCollectionRevision, check = input.stillAuthorized;
      const edition = pending ? await verifyCollectionEdition(pending) : null;
      if (!edition) throw new Error('Invalid edition digest.');
      return mutate(edition, check, (view, rows, all) => {
        const header = state(view, edition.fence), current = latest(all, edition.editionId);
        if (expectedCollectionRevision !== undefined && header.revision !== expectedCollectionRevision
          || !expected && edition.parentEditionDigest === null && expectedCollectionRevision === undefined) throw new Error('Stale initial collection snapshot.');
        if (edition.manifestDigest !== header.manifestDigest || edition.slots.length !== header.manifest.members.length
          || edition.slots.some((slot, i) => slot.memberId !== header.manifest.members[i]!.memberId
            || slot.sourceDigest !== (() => { const member = header.manifest.members[i]!; return member.kind === 'image' ? member.source.sourcePixelDigest : null; })())) throw new Error('Edition census mismatch.');
        if (expected ? !current || current.state !== 'draft' || current.revision !== expected.revision || current.contentDigest !== expected.contentDigest
          || edition.revision !== current.revision + 1 || edition.parentEditionDigest !== current.parentEditionDigest
          : current !== null || edition.revision !== 1 || new Set(all.map(e => e.editionId)).size >= COLLECTION_EDITION_LIMITS.editions) throw new Error('Stale edition revision.');
        const frozenParent = edition.parentEditionDigest === null ? null : all.find(e => e.contentDigest === edition.parentEditionDigest);
        if (edition.parentEditionDigest !== null && (!frozenParent || frozenParent.state !== 'frozen')) throw new Error('Missing edition parent.');
        const parent = current ?? frozenParent;
        if (parent && parent.slots.some((slot, i) => slot.memberId !== edition.slots[i]?.memberId || slot.sourceDigest !== edition.slots[i]?.sourceDigest || slot.groupId !== edition.slots[i]?.groupId || slot.label !== edition.slots[i]?.label)) throw new Error('Edition ancestry mismatch.');
        for (const [i, slot] of edition.slots.entries()) {
          const artifact = slot.artifact, prior = parent?.slots[i]?.artifact;
          for (const review of slot.reviews) {
            const knownReview = all.flatMap(e => e.slots).flatMap(s => s.reviews).find(r => r.reviewId === review.reviewId);
            if (knownReview && json(knownReview) !== json(review)) throw new Error('Review identity is immutable.');
          }
          if (!artifact) { if (prior) throw new Error('Edition cannot omit a selected artifact.'); continue; }
          const known = all.flatMap(e => e.slots).find(s => s.artifact?.identity.artifactId === artifact.identity.artifactId)?.artifact;
          if (known && json(known) !== json(artifact)) throw new Error('Artifact identity is immutable.');
          if (prior && !sameCollectionArtifactIdentity(prior.identity, artifact.identity)) {
            if (artifact.origin.kind === 'collection-result' || artifact.origin.parentArtifactId !== prior.identity.artifactId || artifact.origin.parentPngDigest !== prior.identity.pngDigest) throw new Error('Replacement ancestry mismatch.');
          } else if (!prior && artifact.origin.kind !== 'collection-result') throw new Error('Replacement parent missing.');
        }
        if (rows.some(row => row.id === key(edition.fence, `revision:${edition.editionId}:${edition.revision}`))) throw new Error('Edition revision exists.');
        put(view, envelope(edition.fence, `revision:${edition.editionId}:${edition.revision}`, 'edition', edition), draftPruning(rows, all, edition));
        return immutable(edition);
      });
    },
    async saveDestination(valueEdition, value, check) {
      const edition = parseCollectionEdition(valueEdition); if (!edition) throw new Error('Invalid edition.');
      const chosen = { destinationId: value.destinationId, directoryName: value.directoryName, handle: value.handle };
      if (!collectionId(chosen.destinationId) || !isOpaqueImageCollectionHandle(chosen.handle) || chosen.handle.kind !== 'directory') throw new Error('Invalid edition destination.');
      await mutate(edition, check, (view, rows, all) => {
        requireEdition(all, edition);
        if (edition.state !== 'frozen' || destination(rows, edition) || writes(rows, edition).length) throw new Error('Edition destination already selected.');
        const row = envelope(edition.fence, `destination:${edition.editionId}`, 'destination', { editionDigest: edition.contentDigest, destinationId: chosen.destinationId, directoryName: chosen.directoryName }, chosen.handle);
        destination([...rows, row], edition); put(view, row);
      });
    },
    async readDestination(edition) { const loaded = await load(edition.fence); requireEdition(loaded.all, edition); return destination(loaded.rows, edition); },
    async readWrites(edition) { const loaded = await load(edition.fence); requireEdition(loaded.all, edition); return immutable(writes(loaded.rows, edition)); },
    async commitWrite(input) {
      const edition = parseCollectionEdition(input.edition), expectedRevision = input.expectedRevision, check = input.stillAuthorized;
      if (!edition) throw new Error('Invalid edition.');
      const write = parseCollectionEditionWrite(input.write); if (!write) throw new Error('Invalid edition write.');
      if (write.kind !== 'artifact') {
        const text = collectionEditionSidecarText(edition, write.kind);
        if (write.contentDigest !== await sha256Text(text) || write.bytes !== new TextEncoder().encode(text).length) throw new Error('Edition sidecar mismatch.');
      }
      return mutate(edition, check, (view, rows, all) => {
        requireEdition(all, edition);
        const target = destination(rows, edition), previous = writes(rows, edition), old = previous.find(w => w.intentId === write.intentId);
        if (edition.state !== 'frozen' || write.editionId !== edition.editionId || write.editionDigest !== edition.contentDigest
          || !target || write.destinationId !== target.destinationId || write.directoryName !== target.directoryName) throw new Error('Stale edition destination.');
        if (write.kind === 'artifact' && !edition.slots.some(s => s.memberId === write.memberId && s.artifact && sameCollectionArtifactIdentity(s.artifact.identity, write.artifact))) throw new Error('Edition write artifact mismatch.');
        if (expectedRevision === null) {
          if (old || write.revision !== 1 || write.state !== 'write-intent' || previous.length >= COLLECTION_EDITION_LIMITS.writes
            || previous.some(w => w.groupDirectoryName === write.groupDirectoryName && w.entryName === write.entryName
              || w.kind === write.kind && (w.kind !== 'artifact' || write.kind === 'artifact' && w.memberId === write.memberId))) throw new Error('Duplicate edition write.');
        } else {
          if (!old || old.revision !== expectedRevision || write.revision !== old.revision + 1 || !['write-intent', 'uncertain'].includes(old.state)
            || write.state === 'write-intent' || json({ ...old, revision: 0, state: null, observedDigest: null, observedBytes: null }) !== json({ ...write, revision: 0, state: null, observedDigest: null, observedBytes: null })) throw new Error('Stale edition write.');
        }
        put(view, envelope(edition.fence, `write:${edition.editionId}:${write.intentId}`, 'write', write)); return immutable(write);
      });
    },
    async readSubsetLinks(edition) { const loaded = await load(edition.fence); return immutable(subsetLinks(loaded.rows, edition)); },
    async commitSubsetLink(input) {
      const edition = parseCollectionEdition(input.edition), link = parseCollectionEditionSubsetLink(input.link), expectedRevision = input.expectedRevision, check = input.stillAuthorized;
      if (!edition || !link) throw new Error('Invalid edition subset link.');
      return mutate(edition, check, (view, rows, all) => {
        if (!all.some(e => e.contentDigest === edition.contentDigest && json(e) === json(edition)) || link.editionDigest !== edition.contentDigest
          || link.collectionId === edition.fence.collectionId || link.mapping.some(m => !edition.slots.some(s => s.memberId === m.parentMemberId && s.artifact && sameCollectionArtifactIdentity(s.artifact.identity, m.artifact)))) throw new Error('Stale subset source.');
        const links = subsetLinks(rows, edition), old = links.find(l => l.linkId === link.linkId);
        if (expectedRevision === null) {
          requireEdition(all, edition);
          if (old || link.revision !== 1 || link.status !== 'admission-pending' || links.length >= COLLECTION_EDITION_LIMITS.editions) throw new Error('Duplicate subset admission.');
        } else if (!old || old.revision !== expectedRevision || link.revision !== old.revision + 1 || old.status === 'merged' || link.status === 'admission-pending'
          || old.collectionId !== link.collectionId || json(old.mapping) !== json(link.mapping)
          || old.admittedFence !== null && (json(link.admittedFence) !== json(old.admittedFence) || link.manifestDigest !== old.manifestDigest)) throw new Error('Stale subset admission.');
        if (link.admittedFence !== null) {
          const child = state(view, link.admittedFence);
          if (child.fence.projectId !== edition.fence.projectId || child.manifestDigest !== link.manifestDigest
            || child.manifest.members.length !== link.mapping.length || link.mapping.some((m, i) => {
              const member = child.manifest.members[i]; return !member || member.memberId !== m.memberId || member.kind !== 'image'
                || member.source.originalSha256 !== m.artifact.pngDigest || member.source.sourcePixelDigest !== m.artifact.pixelDigest
                || member.source.encodedBytes !== m.artifact.pngBytes || member.source.width !== m.artifact.width || member.source.height !== m.artifact.height;
            })) throw new Error('Subset admission does not match selected artifacts.');
        }
        put(view, envelope(edition.fence, `subset:${edition.editionId}:${edition.contentDigest}:${link.linkId}`, 'subset-link', link)); return immutable(link);
      });
    },
    async readTaskLinks(edition) { const loaded = await load(edition.fence); return immutable(taskLinks(loaded.rows, edition)); },
    async commitTaskLink(input) {
      const edition = parseCollectionEdition(input.edition), expectedRevision = input.expectedRevision, check = input.stillAuthorized;
      if (!edition) throw new Error('Invalid edition.');
      const link = parseCollectionEditionTaskLink(input.link); if (!link) throw new Error('Invalid edition task link.');
      return mutate(edition, check, (view, rows, all) => {
        if (!all.some(e => e.contentDigest === edition.contentDigest && json(e) === json(edition)) || link.editionDigest !== edition.contentDigest
          || !edition.slots.some(s => s.memberId === link.memberId && s.artifact && sameCollectionArtifactIdentity(s.artifact.identity, link.artifact))) throw new Error('Stale task source.');
        const links = taskLinks(rows, edition), old = links.find(l => l.linkId === link.linkId);
        if (expectedRevision === null) {
          requireEdition(all, edition);
          if (old || link.revision !== 1 || link.status !== 'admission-pending' || links.length >= COLLECTION_EDITION_LIMITS.slots) throw new Error('Duplicate task admission.');
        } else if (!old || old.revision !== expectedRevision || link.revision !== old.revision + 1 || old.status === 'published' || link.status === 'admission-pending'
          || old.taskId !== null && (link.taskId !== old.taskId || link.assignmentId !== old.assignmentId)
          || old.memberId !== link.memberId || !sameCollectionArtifactIdentity(old.artifact, link.artifact)) throw new Error('Stale task admission.');
        put(view, envelope(edition.fence, `task:${edition.editionId}:${edition.contentDigest}:${link.linkId}`, 'task-link', link)); return immutable(link);
      });
    },
  };
}
