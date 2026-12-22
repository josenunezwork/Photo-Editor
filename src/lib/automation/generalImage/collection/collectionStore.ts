import { runImageCollectionTransaction, imageCollectionEditionPixelWindow } from '@/lib/library/imageCollectionAccess';
import { verifyStoredCollectionQualityPage } from './collectionQualityStorage';
/** Local collection transactions serialize lifecycle, shared pixels and conservative worker accounting. */
import { isRecord } from '@/lib/guards';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { ImageCollectionTransaction } from '@/lib/library/imageCollectionTransactions';
import { collectionForgetKey, collectionSpoolKey, IMAGE_COLLECTION_ERASE_ID, IMAGE_COLLECTION_METADATA_LIMIT_BYTES,
  imageCollectionIdFromKey, imageCollectionProjectIdFromKey, imageCollectionUsage, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { SHARED_IMAGE_QUOTA_BYTES, SHARED_IMAGE_QUOTA_ID, sharedImageQuotaUsage, sharedImageActiveItems } from '@/lib/library/sharedImageQuota';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { listProjectMethods, type GeneralImageMethodFence } from '@/lib/automation/generalImage/methodLibrary';
import { digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { parseGeneralImageMethodPreparedReferenceCapability, matchesGeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { parseGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCollectionManifest, parseGeneralImageCollectionManifest, verifyGeneralImageCollectionManifest } from './collectionProtocol';
import { collectionSnapshot, emptyCollectionBudget } from './collectionAccounting';
import { collectionEpoch, collectionId, collectionRowsFor, headerEnvelope, itemEnvelope, readStoredCollectionHeader, readStoredCollectionItems,
  sameCollectionFence, validCollectionFence, collectionItemSnapshot, type StoredCollectionHeader, type StoredCollectionItem } from './collectionStoredRecords';
import type { CollectionStoreInternals, CollectionStoreState, CollectionStoreMutation } from './collectionStoreInternals';
import type { GeneralImageCollectionCreateInput, GeneralImageCollectionFence, GeneralImageCollectionLease, GeneralImageCollectionProjectTicket,
  GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from './collectionStoreTypes';
import { isCollectionReviewPreviewThumbnailOnly } from './collectionReviewPreview';
import { createCollectionReviewReadPorts } from './collectionReviewReadPorts';
import { createCollectionReadPorts } from './collectionReadPorts';
import { createCollectionDeliveryPersistence } from './collectionDeliveryPersistence';
import { createCollectionExecutionPorts } from './collectionExecutionPorts';
import { createCollectionRepairPersistence } from './collectionRepairPersistence';
import { createCollectionReferenceReadPorts } from './collectionReferenceReadPorts';
import { createCollectionReferencePersistence, collectionReferenceReservationBytes, matchesPreparedCollectionReference } from './collectionReferencePersistence';
import { digestGeneralImageCollectionReferenceSet, projectGeneralImageCollectionReferenceWitness } from './collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG } from './collectionReferenceStorage';
import { createCollectionSamplePersistence } from './collectionSamplePersistence';
import { selectionMetadataHold, verifyStoredCollectionSelection } from './collectionSampleStorage';
export type * from './collectionStoreTypes';

export class GeneralImageCollectionStoreError extends Error {
  constructor(readonly reason: 'quota') { super('Collection storage capacity exceeded.'); this.name = 'GeneralImageCollectionStoreError'; }
}

interface Lifecycle { projectId: string; projectIncarnation: string; forgetEpoch: string | null; eraseEpoch: string | null; methodEpoch: string }
const tickets = new WeakMap<object, Lifecycle>();
const leases = new WeakMap<object, { collectionId: string; epoch: string }>();
const methodFenceKey = (projectId: string) => JSON.stringify(['image-method-fence', projectId]);
function immutable<T>(value: T): T {
  const freeze = (entry: unknown): void => { if (entry && typeof entry === 'object' && !Object.isFrozen(entry)) { for (const child of Object.values(entry)) freeze(child); Object.freeze(entry); } };
  const copy = structuredClone(value); freeze(copy); return copy;
}
function assertLease(lease: GeneralImageCollectionLease, collectionId: string): string {
  const current = lease && leases.get(lease); if (!current || current.collectionId !== collectionId) throw new Error('Collection lease required.'); return current.epoch;
}
async function withLease<T>(collectionId: string, work: (lease: GeneralImageCollectionLease) => Promise<T>): Promise<T | null> {
  if (!collectionId || !collectionId.match(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/)) throw new Error('Invalid collection identifier.');
  if (typeof navigator === 'undefined' || !navigator.locks?.request) throw new Error('Collection locks unavailable.');
  return navigator.locks.request(`${scopedResourceName(PROCESS_RESOURCE_NAMES.automationJobs)}:image-collection:${collectionId}`, { ifAvailable: true, mode: 'exclusive' }, async lock => {
    if (!lock) return null; const lease = Object.freeze({}) as GeneralImageCollectionLease;
    leases.set(lease, { collectionId, epoch: crypto.randomUUID() }); try { return await work(lease); } finally { leases.delete(lease); }
  });
}
function lifecycleCurrent(fence: GeneralImageCollectionFence, view: ImageCollectionTransaction): boolean {
  return view.incarnation === fence.projectIncarnation && collectionEpoch(view.rows.headers, collectionForgetKey(fence.projectId)) === fence.forgetEpoch
    && collectionEpoch(view.rows.headers, IMAGE_COLLECTION_ERASE_ID) === fence.eraseEpoch;
}
function requireState(fence: GeneralImageCollectionFence, view: ImageCollectionTransaction): CollectionStoreState {
  if (!validCollectionFence(fence) || !lifecycleCurrent(fence, view)) throw new Error('Stale collection lifecycle.');
  const header = readStoredCollectionHeader(view.rows, fence.projectId, fence.collectionId);
  if (!header || !sameCollectionFence(header.fence, fence)) throw new Error('Stale collection generation.');
  return { header, items: readStoredCollectionItems(view.rows, header), rows: view.rows };
}
function mergeRows(current: readonly unknown[], changed: readonly unknown[], removed: readonly string[] = []): readonly unknown[] {
  const keys = new Set([...removed, ...changed.map(row => isRecord(row) && typeof row.id === 'string' ? row.id : (() => { throw new Error('Invalid collection mutation.'); })())]);
  return [...current.filter(row => !isRecord(row) || !keys.has(String(row.id))), ...changed];
}
function applyMutation<T>(view: ImageCollectionTransaction, current: CollectionStoreState, mutation: CollectionStoreMutation<T>, creating = false): T {
  try {
  const original = current.header; let header = { ...(mutation.header ?? original), revision: creating ? 1 : original.revision + 1, metadataReservedBytes: 0 };
  if (header.fence.projectId !== original.fence.projectId || header.fence.collectionId !== original.fence.collectionId || header.fence.collectionEpoch !== original.fence.collectionEpoch
    || header.manifestDigest !== original.manifestDigest || JSON.stringify(header.manifest) !== JSON.stringify(original.manifest)) throw new Error('Collection identity is immutable.');
  const changes = { headers: [headerEnvelope(header)], items: (mutation.items ?? []).map(item => itemEnvelope(header, item)), sources: mutation.sources ?? [], spool: mutation.spool ?? [] };
  for (const values of Object.values(changes)) for (const value of values) {
    if (!isRecord(value) || imageCollectionProjectIdFromKey(value.id) !== header.fence.projectId || imageCollectionIdFromKey(value.id) !== header.fence.collectionId) throw new Error('Collection key ownership mismatch.');
  }
  for (const key of [...mutation.deleteSources ?? [], ...mutation.deleteSpool ?? []]) if (imageCollectionProjectIdFromKey(key) !== header.fence.projectId || imageCollectionIdFromKey(key) !== header.fence.collectionId) throw new Error('Collection delete ownership mismatch.');
  let rows: ImageCollectionRows = { headers: mergeRows(view.rows.headers, changes.headers), items: mergeRows(view.rows.items, changes.items),
    sources: mergeRows(view.rows.sources, changes.sources, mutation.deleteSources), spool: mergeRows(view.rows.spool, changes.spool, mutation.deleteSpool) };
  let items = readStoredCollectionItems(rows, header); const own = collectionRowsFor(rows, header.fence.projectId, header.fence.collectionId);
  const actual = imageCollectionUsage(own).metadataBytes; const logicalHold = items.reduce((sum, item) => sum + item.metadataHoldBytes, selectionMetadataHold(header.selection));
  if (actual + logicalHold > IMAGE_COLLECTION_METADATA_LIMIT_BYTES) throw new GeneralImageCollectionStoreError('quota');
  header = { ...header, metadataReservedBytes: header.parentReceipt && !header.stopped ? IMAGE_COLLECTION_METADATA_LIMIT_BYTES - actual : logicalHold };
  rows = { ...rows, headers: mergeRows(rows.headers, [headerEnvelope(header)]) };
  try { imageCollectionUsage(rows); } catch (error) {
    if (error instanceof Error && error.message === 'Collection metadata capacity exceeded.') throw new GeneralImageCollectionStoreError('quota'); throw error;
  }
  const editionWindow = imageCollectionEditionPixelWindow(rows, header.fence.projectId, header.fence.collectionId);
  let windowCount = editionWindow.items; let windowPixels = editionWindow.pixels;
  for (const item of items) {
    const member = header.manifest.members[item.index]!;
    const spool = own.spool.find(row => isRecord(row) && row.id === collectionSpoolKey(header.fence.projectId, header.fence.collectionId, item.memberId));
    // This structural exemption never replaces byte verification by the display reader.
    const hasPixels = isRecord(spool) && ['sourcePng', 'resultPng', 'previewPng', 'overlayPng'].some(key => spool[key] instanceof Blob)
      && !isCollectionReviewPreviewThumbnailOnly(header, item, spool);
    if (item.reservedBytes > 0 || hasPixels) { windowCount++; if (member.kind === 'image') windowPixels += member.source.width * member.source.height; }
  }
  if (windowCount > 12 || windowPixels > 12_000_000 || sharedImageActiveItems(rows) > 2) throw new GeneralImageCollectionStoreError('quota');
  const quota = sharedImageQuotaUsage(rows);
  if (quota.committedBytes + quota.reservedBytes > SHARED_IMAGE_QUOTA_BYTES) throw new GeneralImageCollectionStoreError('quota');
  readStoredCollectionHeader(rows, header.fence.projectId, header.fence.collectionId); items = readStoredCollectionItems(rows, header);
  view.stores.headers.put(headerEnvelope(header));
  for (const row of changes.items) view.stores.items.put(row);
  for (const row of changes.sources) view.stores.sources.put(row);
  for (const row of changes.spool) view.stores.spool.put(row);
  for (const key of mutation.deleteSources ?? []) view.stores.sources.delete(key);
  for (const key of mutation.deleteSpool ?? []) view.stores.spool.delete(key);
  view.quotaStore.put({ id: SHARED_IMAGE_QUOTA_ID, ...quota });
  return mutation.result({ header, items, rows });
  } catch (error) {
    if (error instanceof Error && error.message === 'Collection metadata capacity exceeded.') throw new GeneralImageCollectionStoreError('quota'); throw error;
  }
}
const internals: CollectionStoreInternals = {
  async load(value) {
    if (!validCollectionFence(value)) throw new Error('Invalid collection fence.');
    const fence = { ...value };
    const state = await runImageCollectionTransaction(fence.projectId, 'readonly', view => requireState(fence, view));
    if (await digestGeneralImageCollectionManifest(state.header.manifest) !== state.header.manifestDigest
      || state.header.selection && !await verifyStoredCollectionSelection(state.header.manifest, state.header.selection, state.header.parentReceipt)
      || state.header.manifest.sharedReference && state.header.reference?.referenceSetDigest !== await digestGeneralImageCollectionReferenceSet(state.header.manifest.sharedReference)) throw new Error('Corrupt collection manifest digest.');
    return runImageCollectionTransaction(fence.projectId, 'readonly', view => {
      const fresh = requireState(fence, view);
      if (fresh.header.manifestDigest !== state.header.manifestDigest || JSON.stringify(fresh.header.manifest) !== JSON.stringify(state.header.manifest)) throw new Error('Collection manifest changed during read.');
      if (fresh.header.reference?.referenceSetDigest !== state.header.reference?.referenceSetDigest
        || JSON.stringify(fresh.header.selection) !== JSON.stringify(state.header.selection)
        || JSON.stringify(fresh.header.parentReceipt?.selection) !== JSON.stringify(state.header.parentReceipt?.selection)) throw new Error('Collection selection or reference identity changed during read.');
      return fresh;
    });
  },
  async mutate<T>(value: GeneralImageCollectionFence, work: (state: CollectionStoreState) => CollectionStoreMutation<T>): Promise<T> {
    if (!validCollectionFence(value)) throw new Error('Invalid collection fence.');
    const fence = { ...value }; const checked = await internals.load(fence);
    return runImageCollectionTransaction(fence.projectId, 'readwrite', view => { const state = requireState(fence, view);
      if (state.header.manifestDigest !== checked.header.manifestDigest || JSON.stringify(state.header.manifest) !== JSON.stringify(checked.header.manifest)) throw new Error('Collection manifest changed.');
      return applyMutation(view, state, work(state)); });
  },
  async isCurrent(fence, memberId, revision) {
    try { return await runImageCollectionTransaction(fence.projectId, 'readonly', view => { const state = requireState(fence, view); return memberId === '$reference' ? state.header.reference?.revision === revision : state.items.some(item => item.memberId === memberId && item.revision === revision); }); } catch { return false; }
  },
};
async function captureProjectTicket(projectId: string, methodFence: GeneralImageMethodFence): Promise<GeneralImageCollectionProjectTicket | null> {
  const expected = readExactDataRecord(methodFence, { required: ['incarnation', 'epoch'] });
  if (!collectionId(projectId) || !expected || !collectionId(expected.incarnation) || !collectionId(expected.epoch)) return null;
  const expectedIncarnation = expected.incarnation, methodEpoch = expected.epoch;
  const lifecycle = await runImageCollectionTransaction(projectId, 'readonly', (view): Lifecycle | null => {
    const projectIncarnation = view.incarnation;
    if (projectIncarnation === null || projectIncarnation !== expectedIncarnation || collectionEpoch(view.methods, methodFenceKey(projectId)) !== methodEpoch) return null;
    return { projectId, projectIncarnation, methodEpoch, forgetEpoch: collectionEpoch(view.rows.headers, collectionForgetKey(projectId)), eraseEpoch: collectionEpoch(view.rows.headers, IMAGE_COLLECTION_ERASE_ID) };
  });
  if (!lifecycle) return null; const ticket = Object.freeze({}) as GeneralImageCollectionProjectTicket; tickets.set(ticket, lifecycle); return ticket;
}
async function create(input: GeneralImageCollectionCreateInput, lease: GeneralImageCollectionLease): Promise<GeneralImageCollectionSnapshot> {
  const projectId = input.projectId; const manifestDigest = input.manifestDigest; const projectTicket = input.projectTicket;
  const preparedReferenceCapability = parseGeneralImageMethodPreparedReferenceCapability(input.preparedReferenceCapability);
  const preparedReference = input.preparedReference; const checkCurrent = input.stillAuthorized; const stillAuthorized = checkCurrent ?? (() => true);
  const manifest = parseGeneralImageCollectionManifest(input.manifest); const lifecycle = projectTicket && tickets.get(projectTicket);
  if (!manifest || !lifecycle || projectId !== lifecycle.projectId || !Array.isArray(input.names) || input.names.length !== manifest.members.length) throw new Error('Invalid collection intake.');
  if (!stillAuthorized() || (manifest.sharedReference ? typeof checkCurrent !== 'function' || !preparedReference || !matchesPreparedCollectionReference(preparedReference, manifest.sharedReference) : preparedReference !== undefined)) throw new Error('Current prepared collection reference required.');
  if (manifest.method.definition.schema === 'general-image-method-v4' && !matchesGeneralImageMethodPreparedReferenceCapability(manifest.method.definition, preparedReferenceCapability)) throw new Error('Current prepared-reference capability required.');
  const referenceSetDigest = manifest.sharedReference ? await digestGeneralImageCollectionReferenceSet(manifest.sharedReference) : null;
  const owner = assertLease(lease, manifest.collectionId); const names = input.names.map(value => { const row = readExactDataRecord(value, { required: ['memberId', 'name'] }); return row ? { memberId: row.memberId, name: row.name } : null; });
  if (names.some(row => !row || !collectionId(row.memberId) || typeof row.name !== 'string' || row.name.length < 1 || row.name.length > 240) || new Set(names.map(row => row!.memberId)).size !== names.length) throw new Error('Invalid collection local names.');
  if (!await verifyGeneralImageCollectionManifest(manifest) || await digestGeneralImageCollectionManifest(manifest) !== manifestDigest) throw new Error('Invalid collection manifest.');
  const methodKey = JSON.stringify(['image-method', projectId, manifest.method.methodId, manifest.method.contentDigest]);
  const savedBytes = await runImageCollectionTransaction(projectId, 'readonly', view => JSON.stringify(view.methods.find(row => isRecord(row) && row.id === methodKey)));
  const methods = await listProjectMethods(projectId, preparedReferenceCapability);
  if (methods.status !== 'ready' || methods.fence.incarnation !== lifecycle.projectIncarnation || methods.fence.epoch !== lifecycle.methodEpoch
    || !methods.evidence.some(row => row.methodId === manifest.method.methodId && row.contentDigest === manifest.method.contentDigest && row.summary.qualification)
    || !methods.methods.some(method => JSON.stringify(method) === JSON.stringify(manifest.method))) throw new Error('Collection requires a current qualified saved method.');
  if (manifest.method.definition.schema === 'general-image-method-v4') {
    const qualification = methods.evidence.find(row => row.methodId === manifest.method.methodId && row.contentDigest === manifest.method.contentDigest)?.summary.qualification;
    const preparation = qualification?.preparation;
    const witness = manifest.sharedReference ? projectGeneralImageCollectionReferenceWitness(manifest.sharedReference, manifest.method.definition.referenceSlots[0].name) : null;
    if (!witness || preparation?.proofRevision !== 'sam-source-reference-v1' || JSON.stringify(preparation.referenceWitness) !== JSON.stringify(witness)
      || preparation.referenceWitnessDigest !== await digestGeneralImageMethodReferenceWitness(witness)) throw new Error('Collection reference requires matching method qualification.');
  }
  const fence: GeneralImageCollectionFence = { projectId, projectIncarnation: lifecycle.projectIncarnation, collectionId: manifest.collectionId, forgetEpoch: lifecycle.forgetEpoch, eraseEpoch: lifecycle.eraseEpoch, collectionEpoch: crypto.randomUUID(), generation: 1 };
  const header: StoredCollectionHeader = { fence, revision: 1, manifest, manifestDigest, createdAt: Date.now(), stopped: false,
    ...(manifest.sharedReference ? { reference: { storageTag: GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, revision: 1, state: 'reserved' as const, referenceSetDigest: referenceSetDigest!, reservedBytes: collectionReferenceReservationBytes(manifest.sharedReference), thumbnailPngDigest: null, lastRegistration: null } } : {}),
    ...(manifest.canaryPolicy.kind === 'sample-trial' ? { selection: { status: 'pending' as const } } : {}),
    parentReceipt: null, retainedBudget: emptyCollectionBudget(), ledgerRevision: 0, balanceRevision: 0, ownerLeaseEpoch: owner, metadataReservedBytes: 0 };
  const items: StoredCollectionItem[] = manifest.members.map(member => { const name = names.find(row => row!.memberId === member.memberId)?.name;
    if (typeof name !== 'string') throw new Error('Missing collection local name.');
    return { memberId: member.memberId, index: member.index, name, revision: 1, executionState: member.kind === 'unsupported' ? 'unsupported' : 'unattempted', deliveryState: 'not-ready',
      sourceRequired: member.kind === 'image', attemptId: null, taskId: null, deadlineAt: null, reason: member.kind === 'unsupported' ? member.reason : null,
      deliveryIntent: null, active: false, reservedBytes: 0, metadataHoldBytes: 0, budget: emptyCollectionBudget(), admission: null, terminal: null,
      attempts: [], deliveryHistory: [], leaseEpoch: null, sourcePngDigest: null, previewPngDigest: null, overlayPngDigest: null }; });
  const created = await runImageCollectionTransaction(projectId, 'readwrite', view => {
    assertLease(lease, manifest.collectionId);
    if (!stillAuthorized() || preparedReference && manifest.sharedReference && !matchesPreparedCollectionReference(preparedReference, manifest.sharedReference)) throw new Error('Collection reference preparation expired.');
    if (!lifecycleCurrent(fence, view) || collectionEpoch(view.methods, methodFenceKey(projectId)) !== lifecycle.methodEpoch) throw new Error('Stale collection intake ticket.');
    const saved = view.methods.find(row => isRecord(row) && row.id === methodKey);
    if (!isRecord(saved) || JSON.stringify(saved) !== savedBytes || JSON.stringify(parseGeneralImageMethodVersion(saved.version, preparedReferenceCapability)) !== JSON.stringify(manifest.method)) throw new Error('Saved collection method changed.');
    if (readStoredCollectionHeader(view.rows, projectId, manifest.collectionId)) throw new Error('Collection already exists.');
    const jobs = view.rows.headers.filter(row => isRecord(row) && imageCollectionProjectIdFromKey(row.id) === projectId && imageCollectionIdFromKey(row.id) !== null).length;
    if (jobs >= 2) throw new GeneralImageCollectionStoreError('quota');
    return immutable(applyMutation(view, { header, items, rows: view.rows }, { items, result: collectionSnapshot }, true));
  });
  return manifest.sharedReference ? referencePersistence.attachInitialReference({ fence: created.fence, expectedRevision: created.reference!.revision, preparedReference: preparedReference!, stillAuthorized }, lease) : created;
}
async function read(projectId: string, collectionId: string): Promise<GeneralImageCollectionSnapshot | null> {
  if (!collectionId || !projectId) return null;
  const header = await runImageCollectionTransaction(projectId, 'readonly', view => readStoredCollectionHeader(view.rows, projectId, collectionId));
  if (!header) return null; return immutable(collectionSnapshot(await internals.load(header.fence)));
}
async function list(projectId: string, onUnreadable?: (collectionId: string) => void): Promise<readonly GeneralImageCollectionSnapshot[]> {
  const ids = await runImageCollectionTransaction(projectId, 'readonly', view => view.rows.headers.flatMap(row => isRecord(row) && imageCollectionProjectIdFromKey(row.id) === projectId && imageCollectionIdFromKey(row.id) ? [imageCollectionIdFromKey(row.id)!] : []));
  const result: GeneralImageCollectionSnapshot[] = []; const failures: { id: string; error: unknown }[] = [];
  for (const id of ids) {
    try { const snapshot = await read(projectId, id); if (snapshot) result.push(snapshot); } catch (error) { failures.push({ id, error }); }
  }
  if (failures.length && !result.length && !onUnreadable) throw failures[0]!.error;
  for (const { id } of failures) onUnreadable?.(id);
  return Object.freeze(result);
}
const readers = createCollectionReadPorts(internals);
const delivery = createCollectionDeliveryPersistence(internals, readers);
const referenceReaders = createCollectionReferenceReadPorts(internals);
const referencePersistence = createCollectionReferencePersistence(internals, referenceReaders, assertLease);
const execution = createCollectionExecutionPorts(internals, assertLease, read);
const store: GeneralImageCollectionStorePort = { captureProjectTicket, withLease, create, read, list,
  async readPage(input) { if (!Number.isSafeInteger(input.offset) || input.offset < 0 || !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 25) throw new Error('Invalid collection page.');
    const state = await internals.load(input.fence); const items = state.items.slice(input.offset, input.offset + input.limit);
    await verifyStoredCollectionQualityPage(state, items);
    return immutable(items.map(item => collectionItemSnapshot(state.header, item))); },
  readReference: referenceReaders.readReference, isReferenceCurrent: referenceReaders.isReferenceCurrent, reattachReference: referencePersistence.reattachReference, recordReferenceRegistration: referencePersistence.recordReferenceRegistration,
  ...createCollectionReviewReadPorts(internals), ...execution, ...createCollectionSamplePersistence(internals, assertLease), ...createCollectionRepairPersistence(internals, assertLease), readSource: readers.readSource, isSourceCurrent: readers.isSourceCurrent, readResult: readers.readResult, isResultCurrent: readers.isResultCurrent,
  readCanary: readers.readCanary, isCanaryCurrent: readers.isCanaryCurrent, ...delivery,
  async delete(fence, lease) { assertLease(lease, fence.collectionId); await internals.load(fence);
    await runImageCollectionTransaction(fence.projectId, 'readwrite', view => { requireState(fence, view); assertLease(lease, fence.collectionId);
      const own = collectionRowsFor(view.rows, fence.projectId, fence.collectionId);
      const remaining: ImageCollectionRows = { headers: view.rows.headers.filter(row => !own.headers.includes(row)), items: view.rows.items.filter(row => !own.items.includes(row)),
        sources: view.rows.sources.filter(row => !own.sources.includes(row)), spool: view.rows.spool.filter(row => !own.spool.includes(row)) };
      const quota = sharedImageQuotaUsage(remaining);
      for (const kind of ['headers', 'items', 'sources', 'spool'] as const) for (const row of own[kind]) if (isRecord(row) && typeof row.id === 'string') view.stores[kind].delete(row.id);
      view.quotaStore.put({ id: SHARED_IMAGE_QUOTA_ID, ...quota }); }); },
};
export const generalImageCollectionStore = Object.freeze(store);
