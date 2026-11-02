import { parseFiniteQualityRetention, prepareFiniteQualityRetention, finiteQualityRetentionBytes, GENERAL_IMAGE_FINITE_QUALITY_MAX_BYTES } from './finiteQualityStorage';
/**
 * Device-local compute cohorts. Blob admission precedes synchronous IndexedDB
 * writes; project identity, lifecycle fences, reservations and actual encoded
 * bytes commit together. Stored data never restores worker or open authority.
 * See `.codex/gia-image-cohorts.md`.
 */
import type { CheckedRepairSource, RepairSourceRequest } from './repairTypes';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { parseGeneralImageStoredCohortManifest } from './cohortHistory';
import { closeSelectingCohort, parseStoredCohortSelection, selectionReservation, selectionRetainedMicros, verifyStoredCohortSelection } from './cohortSelectionStorage';
import { digestGeneralImageCohortSelectionInput, digestGeneralImageCohortSelectionPolicy, isIssuedGeneralImageCohortSelectionResult, parseGeneralImageCohortSelectionReservation, parseGeneralImageCohortSelectionResult } from './cohortSelectionProtocol';
import { validStoredCohortPreparation, sameStoredCohortPreparation } from './cohortPreparationStorage';
import { isIssuedGeneralImageMethodRegionPreparationSummary, parseGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { readProjectIncarnationV1, runImageCohortTransaction } from '@/lib/library/libraryDb';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { digestGeneralImageCohortManifest, digestGeneralImageCohortVisualRequirements, parseGeneralImageCohortManifest,
  parseGeneralImageCohortResultIdentity, verifyGeneralImageCohortAdmission } from './cohortProtocol';
import { GENERAL_IMAGE_COHORT_LIMITS, type GeneralImageCohortBudgets, type GeneralImageCohortManifest, type GeneralImageStoredCohortManifest, type GeneralImageCohortResultIdentity } from './cohortTypes';
import type { GeneralImageMethodFence } from './methodLibrary';
import { parseGeneralImageMethodVersion } from './methodProtocol';
import { digestGeneralImagePixelBytes } from './pixelDigest';
import { imageCollectionIdFromKey, imageCollectionProjectIdFromKey, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { cohortForgetKey, cohortProjectIdFromKey, sharedImageQuotaUsage, sharedImageActiveItems, cohortStoredUsage, cohortRecordKey, GENERAL_IMAGE_COHORT_ERASE_ID,
  GENERAL_IMAGE_COHORT_QUOTA_BYTES, GENERAL_IMAGE_COHORT_QUOTA_ID, GENERAL_IMAGE_COHORT_MAX_METADATA_BYTES,
  GENERAL_IMAGE_COHORT_SELECTION_RESERVATION_BYTES } from '@/lib/library/imageCohortSchema';
import type { GeneralImageCohortCreateInput, GeneralImageCohortFence, GeneralImageCohortItemCommit, GeneralImageCohortItemWrite,
  GeneralImageCohortLease, GeneralImageCohortProjectTicket, GeneralImageCohortReadyResult, GeneralImageCohortReservation, GeneralImageCohortSnapshot,
  GeneralImageCohortStoredItem, GeneralImageCohortSelectionRecord, GeneralImageCohortSelectionReserve, GeneralImageCohortPreparation, GeneralImageCohortStorePort, GeneralImageCohortSubsetRequest, CheckedGeneralImageCohortOriginals } from './cohortStoreTypes';

export type * from './cohortStoreTypes';
export { GENERAL_IMAGE_COHORT_MAX_METADATA_BYTES } from '@/lib/library/imageCohortSchema';
export const GENERAL_IMAGE_COHORT_MAX_THUMBNAIL_BYTES = 272 * 1024;
const MAX_PROJECT_COHORTS = 2;
const ZERO_BUDGET: GeneralImageCohortBudgets = { modelMicros: 0, imageMicros: 0, totalMicros: 0 };
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export type GeneralImageCohortStoreRefusal = 'invalid' | 'stale' | 'quota' | 'project-missing' | 'corrupt' | 'lease-required' | 'locks-unavailable';
export class GeneralImageCohortStoreError extends Error {
  constructor(readonly reason: GeneralImageCohortStoreRefusal) { super(`Image-set storage refused: ${reason}.`); this.name = 'GeneralImageCohortStoreError'; }
}
function refuse(reason: GeneralImageCohortStoreRefusal): never { throw new GeneralImageCohortStoreError(reason); }

interface StoredItem extends GeneralImageCohortStoredItem { readonly sourcePng: Blob; readonly resultPng: Blob | null; readonly leaseEpoch: string | null }
interface StoredCohort<Manifest extends GeneralImageStoredCohortManifest = GeneralImageStoredCohortManifest> extends Omit<GeneralImageCohortSnapshot<Manifest>, 'items'> {
  readonly id: string; readonly storageVersion: 1; readonly ownerLeaseEpoch: string; readonly items: readonly StoredItem[];
}
interface ProjectLifecycle { readonly projectId: string; readonly projectIncarnation: string; readonly forgetEpoch: string | null; readonly eraseEpoch: string | null; readonly methodEpoch: string }
const projectTickets = new WeakMap<object, ProjectLifecycle>();
const liveLeases = new WeakMap<object, { cohortId: string; ownerId: string }>();
function assertLease(lease: GeneralImageCohortLease, cohortId: string): void {
  if (!lease || liveLeases.get(lease)?.cohortId !== cohortId) refuse('lease-required');
}

/** PNG row filters, deflate overhead and bounded terminal metadata fit in the fixed slack. */
export function minimumGeneralImageCohortOutputBytes(width: number, height: number, options?: { thumbnail?: boolean; preparationOverlay?: boolean }): number {
  if (!whole(width) || !whole(height) || width < 1 || height < 1 || width * height > 2_000_000) refuse('invalid');
  return width * height * 4 + height + 65_536 + (options?.thumbnail ? GENERAL_IMAGE_COHORT_MAX_THUMBNAIL_BYTES : 0)
    + (options?.preparationOverlay ? GENERAL_IMAGE_COHORT_MAX_THUMBNAIL_BYTES : 0);
}
function validBudget(value: unknown): value is GeneralImageCohortBudgets {
  const row = readExactDataRecord(value, { required: ['modelMicros', 'imageMicros', 'totalMicros'] });
  return !!row && whole(row.modelMicros) && whole(row.imageMicros) && whole(row.totalMicros)
    && row.totalMicros >= row.modelMicros + row.imageMicros && row.totalMicros <= 1_000_000_000;
}
function sumBudgets(items: readonly GeneralImageCohortStoredItem[]): GeneralImageCohortBudgets {
  return items.reduce((sum, item) => ({ modelMicros: sum.modelMicros + item.reservedBudget.modelMicros,
    imageMicros: sum.imageMicros + item.reservedBudget.imageMicros, totalMicros: sum.totalMicros + item.reservedBudget.totalMicros }), { ...ZERO_BUDGET });
}
function parseFence(value: unknown): GeneralImageCohortFence | null {
  const row = readExactDataRecord(value, { required: ['projectId', 'cohortId', 'projectIncarnation', 'forgetEpoch', 'eraseEpoch', 'cohortEpoch', 'generation'] });
  return row && id(row.projectId) && id(row.cohortId) && id(row.projectIncarnation) && id(row.cohortEpoch)
    && (row.forgetEpoch === null || id(row.forgetEpoch)) && (row.eraseEpoch === null || id(row.eraseEpoch))
    && whole(row.generation) && row.generation > 0 ? row as unknown as GeneralImageCohortFence : null;
}
const sameFence = (a: GeneralImageCohortFence, b: GeneralImageCohortFence): boolean => a.projectId === b.projectId && a.cohortId === b.cohortId
  && a.projectIncarnation === b.projectIncarnation && a.forgetEpoch === b.forgetEpoch && a.eraseEpoch === b.eraseEpoch
  && a.cohortEpoch === b.cohortEpoch && a.generation === b.generation;
function epoch(rows: readonly unknown[], key: string): string | null {
  const value = rows.find(row => isRecord(row) && row.id === key);
  if (value === undefined) return null;
  const row = readExactDataRecord(value, { required: ['id', 'epoch'] });
  return row && id(row.epoch) ? row.epoch : refuse('corrupt');
}
function liveFence(fence: GeneralImageCohortFence, incarnation: string | null, rows: readonly unknown[]): boolean {
  return incarnation !== null && incarnation === fence.projectIncarnation
    && epoch(rows, cohortForgetKey(fence.projectId)) === fence.forgetEpoch
    && epoch(rows, GENERAL_IMAGE_COHORT_ERASE_ID) === fence.eraseEpoch;
}
function accounted<Manifest extends GeneralImageStoredCohortManifest>(row: StoredCohort<Manifest>): StoredCohort<Manifest> {
  const children = sumBudgets(row.items); const parent = selectionRetainedMicros(row.selection);
  const derived = { ...row, reservedBudget: { ...children, modelMicros: children.modelMicros + parent, totalMicros: children.totalMicros + parent } };
  let usage: ReturnType<typeof cohortStoredUsage>;
  try { usage = cohortStoredUsage(derived); } catch { refuse('corrupt'); }
  if (usage.metadataBytes > GENERAL_IMAGE_COHORT_MAX_METADATA_BYTES) refuse('quota');
  return { ...derived, committedBytes: usage.committedBytes, reservedBytes: usage.reservedBytes };
}
function parseStoredItem(value: unknown): StoredItem | null {
  const v = readExactDataRecord(value, { required: ['itemId', 'revision', 'state', 'sourcePixelDigest', 'sourcePngDigest', 'width', 'height', 'name', 'thumbnail', 'resultThumbnail', 'identity', 'reviewReceiptId', 'reservedBytes', 'reservedBudget', 'dispatched', 'opened', 'reason', 'sourcePng', 'resultPng', 'leaseEpoch'], optional: ['preparation', 'preparationOverlayThumbnail', 'preparationOverlayPngDigest', 'taskId', 'qualityEvidence', 'qualityReviewContext', 'qualityEvidenceOmission'] });
  if (!v || !id(v.itemId) || !whole(v.revision) || v.revision < 1 || !['queued', 'working', 'ready', 'needs-repair', 'unresolved'].includes(String(v.state))
    || !digest(v.sourcePixelDigest) || !digest(v.sourcePngDigest) || !whole(v.width) || !whole(v.height) || v.width < 1 || v.height < 1 || v.width * v.height > 2_000_000
    || typeof v.name !== 'string' || v.name.length > 240 || !(v.sourcePng instanceof Blob) || v.sourcePng.type !== 'image/png'
    || !(v.thumbnail === null || v.thumbnail instanceof Blob && v.thumbnail.size <= GENERAL_IMAGE_COHORT_MAX_THUMBNAIL_BYTES)
    || !(v.resultThumbnail === null || v.resultThumbnail instanceof Blob && v.resultThumbnail.size <= GENERAL_IMAGE_COHORT_MAX_THUMBNAIL_BYTES)
    || !(v.resultPng === null || v.resultPng instanceof Blob && v.resultPng.type === 'image/png') || !whole(v.reservedBytes) || !validBudget(v.reservedBudget)
    || !(v.leaseEpoch === null || id(v.leaseEpoch)) || v.state === 'working' && !id(v.leaseEpoch)
    || typeof v.dispatched !== 'boolean' || typeof v.opened !== 'boolean' || !(v.reason === null || typeof v.reason === 'string' && v.reason.length <= 240)
    || !(v.identity === null || parseGeneralImageCohortResultIdentity(v.identity)) || !(v.reviewReceiptId === null || digest(v.reviewReceiptId))) return null;
  if (Object.hasOwn(v, 'taskId') && (!id(v.taskId) || v.state === 'queued')) return null;
  if (v.preparation !== undefined && !parseGeneralImageMethodRegionPreparationSummary(v.preparation)) return null;
  if (v.preparationOverlayThumbnail !== undefined && !(v.preparationOverlayThumbnail === null
    || v.preparationOverlayThumbnail instanceof Blob && v.preparationOverlayThumbnail.type === 'image/png'
      && v.preparationOverlayThumbnail.size > 0 && v.preparationOverlayThumbnail.size <= GENERAL_IMAGE_COHORT_MAX_THUMBNAIL_BYTES)) return null;
  if (v.preparationOverlayThumbnail != null ? !digest(v.preparationOverlayPngDigest)
    : v.preparationOverlayPngDigest !== undefined && v.preparationOverlayPngDigest !== null) return null;
  if (v.preparation === undefined && (v.preparationOverlayThumbnail !== undefined || v.preparationOverlayPngDigest !== undefined)) return null;
  if ((v.state === 'queued' || v.state === 'working') && v.preparation !== undefined) return null;
  if (v.state === 'ready' && (!v.identity || !v.resultPng || !v.reviewReceiptId || v.dispatched !== true)) return null;
  if (v.state !== 'ready' && v.opened || v.state !== 'working' && v.reservedBytes !== 0) return null;
  if (v.state === 'working' && (v.reservedBytes < minimumGeneralImageCohortOutputBytes(v.width, v.height) || v.reservedBudget.modelMicros < 1)) return null;
  if (v.state === 'queued' && (v.dispatched || v.leaseEpoch !== null || v.resultPng || v.identity || v.reviewReceiptId
    || JSON.stringify(v.reservedBudget) !== JSON.stringify(ZERO_BUDGET))) return null;
  if (v.dispatched === false && v.state !== 'working' && JSON.stringify(v.reservedBudget) !== JSON.stringify(ZERO_BUDGET)) return null;
  return v as unknown as StoredItem;
}
function parseStored(value: unknown): StoredCohort | null {
  const v = readExactDataRecord(value, { required: ['id', 'storageVersion', 'fence', 'manifest', 'manifestDigest', 'createdAt', 'stopped', 'items', 'committedBytes', 'reservedBytes', 'reservedBudget', 'ownerLeaseEpoch'], optional: ['selection', 'selectionReservedBytes'] });
  const fence = v ? parseFence(v.fence) : null; const manifest = v ? parseGeneralImageStoredCohortManifest(v.manifest)?.manifest : null;
  if (!v || v.storageVersion !== 1 || !id(v.ownerLeaseEpoch) || !fence || !manifest || manifest.cohortId !== fence.cohortId || v.id !== cohortRecordKey(fence.projectId, fence.cohortId)
    || !digest(v.manifestDigest) || !whole(v.createdAt) || typeof v.stopped !== 'boolean' || !Array.isArray(v.items) || v.items.length !== manifest.items.length
    || !whole(v.committedBytes) || !whole(v.reservedBytes) || !validBudget(v.reservedBudget)) return null;
  const items = v.items.map(parseStoredItem);
  if (items.some((item, index) => !item || item.itemId !== manifest.items[index]!.itemId || item.sourcePixelDigest !== manifest.items[index]!.sourcePixelDigest
    || item.width !== manifest.items[index]!.width || item.height !== manifest.items[index]!.height)) return null;
  if (items.some(item => !item || item.preparation !== undefined && !validStoredCohortPreparation(manifest, item.itemId, item.preparation)
    || item.state === 'ready' && (!validStoredCohortPreparation(manifest, item.itemId, item.identity?.preparation)
      || !sameStoredCohortPreparation(item.preparation, item.identity?.preparation))
    || item.state === 'working' && item.reservedBytes < minimumGeneralImageCohortOutputBytes(item.width, item.height,
      { preparationOverlay: manifest.method.definition.regionPreparation !== undefined }))) return null;
  try { for (const item of items as StoredItem[]) {
    if (Object.hasOwn(item, 'qualityEvidence') || Object.hasOwn(item, 'qualityReviewContext') || Object.hasOwn(item, 'qualityEvidenceOmission')) {
      if (item.state !== 'ready' || !item.identity || !item.taskId) return null;
      const fields = parseFiniteQualityRetention(item, { taskId: item.taskId, sourcePixelDigest: item.sourcePixelDigest, candidatePixelDigest: item.identity.candidatePixelDigest, width: item.width, height: item.height, requirements: manifest.visualRequirements });
      if (finiteQualityRetentionBytes(fields) > GENERAL_IMAGE_FINITE_QUALITY_MAX_BYTES) return null;
    }
  } } catch { return null; }
  const selection = v.selection === undefined ? undefined : parseStoredCohortSelection(v.selection, manifest, v.manifestDigest as string);
  if (selection === null || (manifest.canarySelectionPolicy?.kind === 'representative') !== (selection !== undefined)) return null;
  if (selection?.status === 'selecting' ? v.selectionReservedBytes !== GENERAL_IMAGE_COHORT_SELECTION_RESERVATION_BYTES : v.selectionReservedBytes !== undefined) return null;
  const parsed = { ...v, fence, manifest, items, ...(selection ? { selection } : {}) } as unknown as StoredCohort;
  try {
    const usage = accounted(parsed);
    return usage.committedBytes === parsed.committedBytes && usage.reservedBytes === parsed.reservedBytes
      && JSON.stringify(usage.reservedBudget) === JSON.stringify(parsed.reservedBudget) ? parsed : null;
  } catch { return null; }
}
function snapshot<Manifest extends GeneralImageStoredCohortManifest>(row: StoredCohort<Manifest>): GeneralImageCohortSnapshot<Manifest> {
  const { id: _id, storageVersion: _version, ownerLeaseEpoch: _ownerLeaseEpoch, ...rest } = row;
  return { ...rest, items: row.items.map(({ sourcePng: _source, resultPng: _result, leaseEpoch: _leaseEpoch, ...item }) => item) };
}
function rowFor(rows: readonly unknown[], projectId: string, cohortId: string): StoredCohort | null {
  const value = rows.find(row => isRecord(row) && row.id === cohortRecordKey(projectId, cohortId));
  return value === undefined ? null : parseStored(value) ?? refuse('corrupt');
}
function requireRow(fence: GeneralImageCohortFence, incarnation: string | null, rows: readonly unknown[]): StoredCohort {
  if (!parseFence(fence) || !liveFence(fence, incarnation, rows)) refuse('stale');
  const row = rowFor(rows, fence.projectId, fence.cohortId);
  return row && sameFence(row.fence, fence) ? row : refuse('stale');
}
function writeRow<Manifest extends GeneralImageStoredCohortManifest>(row: StoredCohort<Manifest>, rows: readonly unknown[], store: IDBObjectStore, collections: ImageCollectionRows): StoredCohort<Manifest> {
  const next = accounted(row);
  const quota = sharedImageQuotaUsage([...rows.filter(value => !isRecord(value) || value.id !== row.id), next], collections);
  if (quota.committedBytes + quota.reservedBytes > GENERAL_IMAGE_COHORT_QUOTA_BYTES) refuse('quota');
  const budget = next.manifest.budgets;
  const terminalSelectionOverage = next.stopped && next.selection?.status === 'blocked'
    && next.selection.reservation.retainedMicros > next.selection.reservation.reservedMicros;
  if ((next.reservedBudget.modelMicros > budget.modelMicros || next.reservedBudget.imageMicros > budget.imageMicros
    || next.reservedBudget.totalMicros > budget.totalMicros) && !terminalSelectionOverage) refuse('quota');
  store.put(next); store.put({ id: GENERAL_IMAGE_COHORT_QUOTA_ID, ...quota });
  return next;
}
function currentItem(row: StoredCohort, input: GeneralImageCohortItemWrite): StoredItem {
  const item = row.items.find(item => item.itemId === input.itemId);
  return item && item.revision === input.expectedRevision ? item : refuse('stale');
}
function updateItem(row: StoredCohort, item: StoredItem): StoredCohort {
  return { ...row, items: row.items.map(before => before.itemId === item.itemId ? item : before) };
}

async function checkedPng(blob: Blob, width: number, height: number, pixelDigest?: string): Promise<{ pngDigest: string; pixelDigest: string }> {
  if (!(blob instanceof Blob) || blob.type !== 'image/png' || blob.size < 1 || blob.size > minimumGeneralImageCohortOutputBytes(width, height)) refuse('invalid');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length < 24) refuse('invalid');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(16) !== width || view.getUint32(20) !== height) refuse('invalid');
  const decoded = await decodeRgba8Png(bytes);
  if (decoded.width !== width || decoded.height !== height) refuse('invalid');
  const raw = new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);
  const actualPixels = await digestGeneralImagePixelBytes(raw);
  const pngDigest = await sha256Bytes(bytes);
  if (pixelDigest !== undefined && actualPixels !== pixelDigest || await sha256Bytes(encodeRgba8Png(decoded)) !== pngDigest) refuse('invalid');
  return { pngDigest, pixelDigest: actualPixels };
}
async function checkedThumbnail(blob: Blob | null | undefined): Promise<Blob | null> {
  if (blob == null) return null;
  if (!(blob instanceof Blob) || blob.type !== 'image/png' || blob.size < 1 || blob.size > GENERAL_IMAGE_COHORT_MAX_THUMBNAIL_BYTES) refuse('invalid');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // Inspect the bounded header before decoding, so a malicious small compressed image cannot allocate a large thumbnail.
  if (bytes.length < 24) refuse('invalid');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16); const height = view.getUint32(20);
  if (width < 1 || height < 1 || width > 256 || height > 256) refuse('invalid');
  const decoded = await decodeRgba8Png(bytes);
  return decoded.width <= 256 && decoded.height <= 256 ? blob : refuse('invalid');
}
async function verifyManifest(row: StoredCohort): Promise<void> {
  if (await digestGeneralImageCohortManifest(row.manifest) !== row.manifestDigest
    || !await verifyStoredCohortSelection(row.manifest, row.selection)) refuse('corrupt');
  for (const item of row.items) if (item.qualityReviewContext) {
    const fields = await prepareFiniteQualityRetention(item, { taskId: item.taskId!, sourcePixelDigest: item.sourcePixelDigest, candidatePixelDigest: item.identity!.candidatePixelDigest, width: item.width, height: item.height, requirements: row.manifest.visualRequirements }).catch(() => refuse('corrupt'));
    if (fields.qualityEvidenceOmission) refuse('corrupt');
  }
}
function validIdentity(row: StoredCohort, item: StoredItem, value: GeneralImageCohortResultIdentity, visualDigest: string): boolean {
  const member = row.manifest.items.find(member => member.itemId === item.itemId);
  return !!member && value.cohortId === row.fence.cohortId && value.itemId === item.itemId && value.manifestDigest === row.manifestDigest
    && value.sourcePixelDigest === item.sourcePixelDigest && value.candidatePixelDigest !== item.sourcePixelDigest
    && value.methodContentDigest === row.manifest.method.contentDigest && value.invocationDigest === member.invocationDigest
    && (value.serviceContextDigest ?? null) === row.manifest.serviceContextDigest && value.visualRequirementsDigest === visualDigest
    && validStoredCohortPreparation(row.manifest, item.itemId, value.preparation);
}

async function withLease<T>(cohortId: string, work: (lease: GeneralImageCohortLease) => Promise<T>): Promise<T | null> {
  if (!id(cohortId)) refuse('invalid');
  if (typeof navigator === 'undefined' || !navigator.locks?.request) refuse('locks-unavailable');
  return navigator.locks.request(`${scopedResourceName(PROCESS_RESOURCE_NAMES.automationJobs)}:image-cohort:${cohortId}`, { mode: 'exclusive', ifAvailable: true }, async lock => {
    if (!lock) return null;
    const lease = Object.freeze({}) as GeneralImageCohortLease;
    liveLeases.set(lease, { cohortId, ownerId: crypto.randomUUID() });
    try { return await work(lease); } finally { liveLeases.delete(lease); }
  });
}
async function captureProjectTicket(projectId: string, methodFence: GeneralImageMethodFence): Promise<GeneralImageCohortProjectTicket | null> {
  const expected = readExactDataRecord(methodFence, { required: ['incarnation', 'epoch'] });
  if (!id(projectId) || !expected || !id(expected.incarnation) || !id(expected.epoch)) refuse('invalid');
  const incarnation = await readProjectIncarnationV1(projectId);
  if (!incarnation || incarnation !== expected.incarnation) return null;
  const lifecycle = await runImageCohortTransaction(projectId, 'readonly', (identity, rows, _store, methods) => {
    if (identity !== incarnation || epoch(methods, JSON.stringify(['image-method-fence', projectId])) !== expected.epoch) return null;
    return { projectId, projectIncarnation: incarnation, forgetEpoch: epoch(rows, cohortForgetKey(projectId)), eraseEpoch: epoch(rows, GENERAL_IMAGE_COHORT_ERASE_ID), methodEpoch: expected.epoch as string };
  });
  if (!lifecycle) return null;
  const ticket = Object.freeze({}) as GeneralImageCohortProjectTicket;
  projectTickets.set(ticket, lifecycle);
  return ticket;
}
async function create(input: GeneralImageCohortCreateInput, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot<GeneralImageCohortManifest>> {
  const checkedOriginals = input.checkedOriginals;
  const manifest = parseGeneralImageCohortManifest(input.manifest);
  if (!id(input.projectId) || !manifest || !digest(input.manifestDigest) || !Array.isArray(input.sources)
    || input.sources.length !== manifest.items.length) refuse('invalid');
  const projectId = input.projectId; const manifestDigest = input.manifestDigest;
  if (checkedOriginals && (!issuedSubsetOriginals.has(checkedOriginals) || checkedOriginals.fence.projectId !== projectId
    || checkedOriginals.fence.cohortId === manifest.cohortId || checkedOriginals.sources.length !== manifest.items.length)) refuse('stale');
  assertLease(lease, manifest.cohortId);
  const lifecycle = input.projectTicket && projectTickets.get(input.projectTicket);
  if (!lifecycle || lifecycle.projectId !== projectId) refuse('stale');
  const fence: GeneralImageCohortFence = { projectId, projectIncarnation: lifecycle.projectIncarnation, forgetEpoch: lifecycle.forgetEpoch, eraseEpoch: lifecycle.eraseEpoch, cohortId: manifest.cohortId, cohortEpoch: crypto.randomUUID(), generation: 1 };
  await runImageCohortTransaction(projectId, 'readonly', (identity, rows, _store, methods) => {
    if (!liveFence(fence, identity, rows) || epoch(methods, JSON.stringify(['image-method-fence', projectId])) !== lifecycle.methodEpoch) refuse('stale');
  });
  if (!await verifyGeneralImageCohortAdmission({ version: GENERAL_IMAGE_PROTOCOL, manifest, manifestDigest })) refuse('invalid');
  const sources = input.sources.map(source => ({ ...source }));
  const items: StoredItem[] = [];
  for (const member of manifest.items) {
    const source = sources.find(source => source.itemId === member.itemId);
    if (!source || typeof source.name !== 'string' || source.name.length > 240) refuse('invalid');
    const sourcePng = source.sourcePng; const thumbnail = source.thumbnail; const name = source.name;
    const checked = await checkedPng(sourcePng, member.width, member.height, member.sourcePixelDigest);
    if (checkedOriginals) {
      const original = checkedOriginals.sources[items.length];
      if (!original || checkedOriginals.sources.some(source => source.itemId === member.itemId) || original.sourcePngDigest !== checked.pngDigest
        || original.sourcePixelDigest !== member.sourcePixelDigest || original.width !== member.width || original.height !== member.height
        || original.name !== name) refuse('invalid');
    }
    items.push({ itemId: member.itemId, revision: 1, state: 'queued', sourcePixelDigest: member.sourcePixelDigest, sourcePngDigest: checked.pngDigest,
      width: member.width, height: member.height, name, sourcePng, thumbnail: await checkedThumbnail(thumbnail), resultPng: null, resultThumbnail: null,
      identity: null, reviewReceiptId: null, reservedBytes: 0, reservedBudget: { ...ZERO_BUDGET }, dispatched: false, opened: false, reason: null, leaseEpoch: null });
  }
  const row: StoredCohort<GeneralImageCohortManifest> = { id: cohortRecordKey(projectId, manifest.cohortId), storageVersion: 1, ownerLeaseEpoch: liveLeases.get(lease)!.ownerId, fence, manifest,
    manifestDigest, createdAt: Date.now(), stopped: false, items,
    ...(manifest.canarySelectionPolicy?.kind === 'representative' ? { selection: { status: 'pending' as const, revision: 1 } } : {}), committedBytes: 0, reservedBytes: 0, reservedBudget: { ...ZERO_BUDGET } };
  return runImageCohortTransaction(projectId, 'readwrite', (identity, rows, store, methods, collections) => {
    assertLease(lease, manifest.cohortId);
    if (!liveFence(fence, identity, rows) || epoch(methods, JSON.stringify(['image-method-fence', projectId])) !== lifecycle.methodEpoch) refuse('stale');
    if (checkedOriginals) requireSubsetOriginals(checkedOriginals, identity, rows);
    const saved = methods.find(value => isRecord(value) && value.id === JSON.stringify(['image-method', projectId, manifest.method.methodId, manifest.method.contentDigest]));
    const envelope = readExactDataRecord(saved, { required: ['id', 'projectId', 'version', 'evidence'], optional: ['evidenceDigest', 'learningObservations'] });
    if (!envelope || envelope.projectId !== projectId || JSON.stringify(parseGeneralImageMethodVersion(envelope.version)) !== JSON.stringify(manifest.method)) refuse('stale');
    if (rows.some(value => isRecord(value) && value.id === row.id)) refuse('stale');
    if (rows.filter(value => isRecord(value) && typeof value.id === 'string' && cohortProjectIdFromKey(value.id) === projectId
      && value.id !== cohortForgetKey(projectId)).length + collections.headers.filter(value => isRecord(value)
      && imageCollectionProjectIdFromKey(value.id) === projectId && imageCollectionIdFromKey(value.id) !== null).length >= MAX_PROJECT_COHORTS) refuse('quota');
    return snapshot(writeRow(row, rows, store, collections));
  }, manifest.method);
}
async function readStored(projectId: string, cohortId: string): Promise<StoredCohort | null> {
  if (!id(projectId) || !id(cohortId)) refuse('invalid');
  return runImageCohortTransaction(projectId, 'readonly', (incarnation, rows) => {
    const row = rowFor(rows, projectId, cohortId);
    return row && liveFence(row.fence, incarnation, rows) ? row : null;
  });
}
async function read(projectId: string, cohortId: string): Promise<GeneralImageCohortSnapshot | null> {
  const row = await readStored(projectId, cohortId);
  if (!row) return null;
  await verifyManifest(row); return snapshot(row);
}
async function list(projectId: string): Promise<readonly GeneralImageCohortSnapshot[]> {
  if (!id(projectId)) refuse('invalid');
  const rows = await runImageCohortTransaction(projectId, 'readonly', (incarnation, values) => values.flatMap(value => {
    if (!isRecord(value) || typeof value.id !== 'string' || cohortProjectIdFromKey(value.id) !== projectId || value.id === cohortForgetKey(projectId)) return [];
    const row = parseStored(value) ?? refuse('corrupt');
    return liveFence(row.fence, incarnation, values) ? [row] : [];
  }));
  for (const row of rows) await verifyManifest(row);
  return rows.map(snapshot);
}
async function readSource(fence: GeneralImageCohortFence, itemId: string): Promise<Blob> {
  const row = await readStored(fence.projectId, fence.cohortId);
  if (!row || !sameFence(row.fence, fence)) refuse('stale');
  const item = row.items.find(item => item.itemId === itemId) ?? refuse('invalid');
  await verifyManifest(row);
  if ((await checkedPng(item.sourcePng, item.width, item.height, item.sourcePixelDigest)).pngDigest !== item.sourcePngDigest) refuse('corrupt');
  await runImageCohortTransaction(fence.projectId, 'readonly', (incarnation, rows) => requireRow(fence, incarnation, rows));
  return item.sourcePng;
}
const issuedRepairSources = new WeakSet<object>();
const issuedSubsetOriginals = new WeakSet<object>();
function subsetItems(row: StoredCohort, request: GeneralImageCohortSubsetRequest): StoredItem[] {
  if (row.manifestDigest !== request.manifestDigest || request.items.length < 1
    || request.items.length > GENERAL_IMAGE_COHORT_LIMITS.maxItems) refuse('stale');
  let previousIndex = -1;
  return request.items.map(member => {
    const index = row.items.findIndex(item => item.itemId === member.itemId);
    if (index <= previousIndex) refuse('stale');
    previousIndex = index;
    const item = row.items[index]!;
    if (item.revision !== member.expectedRevision || item.sourcePixelDigest !== member.sourcePixelDigest
      || item.sourcePngDigest !== member.sourcePngDigest) refuse('stale');
    return item;
  });
}
function requireSubsetOriginals(originals: CheckedGeneralImageCohortOriginals, incarnation: string | null, rows: readonly unknown[]): void {
  if (!issuedSubsetOriginals.has(originals)) refuse('stale');
  subsetItems(requireRow(originals.fence, incarnation, rows), originals);
}
async function isSubsetOriginalsCurrent(originals: CheckedGeneralImageCohortOriginals): Promise<boolean> {
  try {
    if (!issuedSubsetOriginals.has(originals)) return false;
    return await runImageCohortTransaction(originals.fence.projectId, 'readonly', (incarnation, rows) => {
      requireSubsetOriginals(originals, incarnation, rows); return true;
    });
  } catch { return false; }
}
async function readSubsetOriginals(input: GeneralImageCohortSubsetRequest): Promise<CheckedGeneralImageCohortOriginals | null> {
  if (!parseFence(input.fence) || !digest(input.manifestDigest) || !Array.isArray(input.items)
    || input.items.length < 1 || input.items.length > GENERAL_IMAGE_COHORT_LIMITS.maxItems
    || input.items.some(item => !id(item.itemId) || !whole(item.expectedRevision) || item.expectedRevision < 1
      || !digest(item.sourcePixelDigest) || !digest(item.sourcePngDigest))) return null;
  const request = { fence: Object.freeze({ ...input.fence }), manifestDigest: input.manifestDigest,
    items: Object.freeze(input.items.map(item => Object.freeze({ ...item }))) };
  const row = await readStored(request.fence.projectId, request.fence.cohortId);
  if (!row || !sameFence(row.fence, request.fence)) return null;
  let items: StoredItem[];
  try { items = subsetItems(row, request); } catch { return null; }
  await verifyManifest(row);
  const sources = [];
  for (const item of items) {
    if ((await checkedPng(item.sourcePng, item.width, item.height, item.sourcePixelDigest)).pngDigest !== item.sourcePngDigest) refuse('corrupt');
    const member = row.manifest.items.find(member => member.itemId === item.itemId)!;
    sources.push(Object.freeze({ itemId: item.itemId, name: item.name, width: item.width, height: item.height,
      png: item.sourcePng, sourcePixelDigest: item.sourcePixelDigest, sourcePngDigest: item.sourcePngDigest,
      invocation: Object.freeze({ parameters: Object.freeze(member.invocation.parameters.map(parameter => Object.freeze({ ...parameter }))),
        referenceBindings: Object.freeze(member.invocation.referenceBindings.map(binding => Object.freeze({ ...binding }))) }) }));
  }
  const originals = Object.freeze({ ...request, goal: row.manifest.goal, sourceMethodDigest: row.manifest.method.contentDigest,
    sources: Object.freeze(sources) }) as CheckedGeneralImageCohortOriginals;
  issuedSubsetOriginals.add(originals);
  return await isSubsetOriginalsCurrent(originals) ? originals : null;
}
function repairItem(row: StoredCohort, request: RepairSourceRequest): StoredItem {
  const item = currentItem(row, request);
  return item.state === 'needs-repair' || item.state === 'unresolved' ? item : refuse('stale');
}
async function isRepairSourceCurrent(source: CheckedRepairSource): Promise<boolean> {
  try {
    if (!issuedRepairSources.has(source)) return false;
    return await runImageCohortTransaction(source.fence.projectId, 'readonly', (incarnation, rows) => {
      const row = requireRow(source.fence, incarnation, rows);
      const item = repairItem(row, source);
      return row.manifestDigest === source.manifestDigest && item.sourcePngDigest === source.sourcePngDigest
        && item.sourcePixelDigest === source.sourcePixelDigest && item.width === source.width && item.height === source.height;
    });
  } catch { return false; }
}
async function readRepairSource(input: RepairSourceRequest): Promise<CheckedRepairSource | null> {
  const request = { ...input, fence: Object.freeze({ ...input.fence }) };
  const row = await readStored(request.fence.projectId, request.fence.cohortId);
  if (!row || !sameFence(row.fence, request.fence)) return null;
  let item: StoredItem;
  try { item = repairItem(row, request); } catch { return null; }
  await verifyManifest(row);
  if ((await checkedPng(item.sourcePng, item.width, item.height, item.sourcePixelDigest)).pngDigest !== item.sourcePngDigest) refuse('corrupt');
  const source: CheckedRepairSource = Object.freeze({ ...request, manifestDigest: row.manifestDigest, png: item.sourcePng,
    name: item.name, width: item.width, height: item.height, sourcePngDigest: item.sourcePngDigest, sourcePixelDigest: item.sourcePixelDigest,
    context: Object.freeze({ projectId: request.fence.projectId, goal: row.manifest.goal,
      visualRequirements: Object.freeze(row.manifest.visualRequirements.map(requirement => Object.freeze({ ...requirement }))),
      methodHint: Object.freeze({ methodId: row.manifest.method.methodId, contentDigest: row.manifest.method.contentDigest }), failureReason: item.reason }) });
  issuedRepairSources.add(source);
  return await isRepairSourceCurrent(source) ? source : null;
}
async function reserveSelection(input: GeneralImageCohortSelectionReserve, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot> {
  const request = { ...input, fence: { ...input.fence } };
  if (!whole(request.expectedRevision) || request.expectedRevision < 1 || !id(request.admissionId) || typeof request.stillAuthorized !== 'function') refuse('invalid');
  assertLease(lease, request.fence.cohortId);
  const before = await readStored(request.fence.projectId, request.fence.cohortId);
  if (!before || !sameFence(before.fence, request.fence) || before.selection?.status !== 'pending'
    || before.selection.revision !== request.expectedRevision || !parseGeneralImageCohortManifest(before.manifest)) refuse('stale');
  await verifyManifest(before);
  const policy = before.manifest.canarySelectionPolicy;
  if (policy?.kind !== 'representative') refuse('invalid');
  const reservation = parseGeneralImageCohortSelectionReservation({ cohortId: before.fence.cohortId, manifestDigest: before.manifestDigest,
    admissionId: request.admissionId, selectionPolicyDigest: await digestGeneralImageCohortSelectionPolicy(policy), sheetDigest: policy.sheetDigest,
    inputDigest: await digestGeneralImageCohortSelectionInput(before.manifest as GeneralImageCohortManifest), routingPolicyId: policy.routingPolicyId,
    model: policy.model, reservedMicros: policy.modelCeilingMicros, retainedMicros: policy.modelCeilingMicros }) ?? refuse('invalid');
  return runImageCohortTransaction(request.fence.projectId, 'readwrite', (incarnation, rows, store, _methods, collections) => {
    assertLease(lease, request.fence.cohortId); const row = requireRow(request.fence, incarnation, rows);
    if (row.manifestDigest !== before.manifestDigest || JSON.stringify(row.manifest) !== JSON.stringify(before.manifest)
      || row.ownerLeaseEpoch !== liveLeases.get(lease)!.ownerId || row.stopped || row.selection?.status !== 'pending'
      || row.selection.revision !== request.expectedRevision || row.items.some(item => item.state !== 'queued') || !request.stillAuthorized()) refuse('stale');
    return snapshot(writeRow({ ...row, selectionReservedBytes: GENERAL_IMAGE_COHORT_SELECTION_RESERVATION_BYTES,
      selection: { status: 'selecting', revision: row.selection.revision + 1, reservation } }, rows, store, collections));
  });
}
async function recordSelection(input: GeneralImageCohortSelectionRecord, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot> {
  if (!isIssuedGeneralImageCohortSelectionResult(input.result) || typeof input.stillAuthorized !== 'function'
    || !whole(input.expectedRevision) || input.expectedRevision < 1) refuse('invalid');
  const request = { ...input, fence: { ...input.fence } };
  assertLease(lease, request.fence.cohortId);
  const before = await readStored(request.fence.projectId, request.fence.cohortId);
  if (!before || !sameFence(before.fence, request.fence) || before.selection?.status !== 'selecting'
    || before.selection.revision !== request.expectedRevision || !parseGeneralImageCohortManifest(before.manifest)) refuse('stale');
  await verifyManifest(before);
  const parsed = parseGeneralImageCohortSelectionResult(request.result, before.manifest.items.length) ?? refuse('invalid');
  const next = parseStoredCohortSelection({ ...parsed, revision: before.selection.revision + 1 }, before.manifest, before.manifestDigest) ?? refuse('invalid');
  if (next.status === 'pending' || next.status === 'selecting' || !await verifyStoredCohortSelection(before.manifest, next)) refuse('invalid');
  const held = before.selection.reservation; const received = selectionReservation(next);
  if (held.admissionId !== received.admissionId || held.selectionPolicyDigest !== received.selectionPolicyDigest
    || held.inputDigest !== received.inputDigest || held.sheetDigest !== received.sheetDigest || held.routingPolicyId !== received.routingPolicyId
    || held.model !== received.model) refuse('invalid');
  const expected = JSON.stringify(before.selection);
  return runImageCohortTransaction(request.fence.projectId, 'readwrite', (incarnation, rows, store, _methods, collections) => {
    assertLease(lease, request.fence.cohortId); const row = requireRow(request.fence, incarnation, rows);
    if (row.manifestDigest !== before.manifestDigest || JSON.stringify(row.manifest) !== JSON.stringify(before.manifest)
      || row.ownerLeaseEpoch !== liveLeases.get(lease)!.ownerId || row.stopped || row.selection?.status !== 'selecting'
      || row.selection.revision !== request.expectedRevision || JSON.stringify(row.selection) !== expected
      || row.items.some(item => item.state !== 'queued') || !request.stillAuthorized()) refuse('stale');
    const blocked = next.status === 'blocked';
    const { selectionReservedBytes: heldBytes, ...base } = row;
    const updated = accounted({ ...base, selection: next, ...(blocked ? { stopped: true, fence: { ...row.fence, generation: row.fence.generation + 1 },
      items: row.items.map(item => ({ ...item, state: 'unresolved' as const, revision: item.revision + 1, reason: 'selection-blocked' })) } : {}) });
    if (updated.committedBytes - row.committedBytes > (heldBytes ?? 0)) refuse('quota');
    return snapshot(writeRow(updated, rows, store, collections));
  });
}
async function reserveItem(input: GeneralImageCohortReservation, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot> {
  const fence = { ...input.fence }; const itemId = input.itemId; const expectedRevision = input.expectedRevision;
  const reservedBytes = input.reservedBytes; const budget = { ...input.budget }; const taskId = input.taskId;
  if (Object.hasOwn(input, 'taskId') && !id(taskId)) refuse('invalid');
  if (!whole(reservedBytes) || !validBudget(budget) || budget.modelMicros < 1) refuse('invalid');
  return runImageCohortTransaction(fence.projectId, 'readwrite', (incarnation, rows, store, _methods, collections) => {
    assertLease(lease, fence.cohortId);
    const row = requireRow(fence, incarnation, rows); const item = currentItem(row, { fence, itemId, expectedRevision });
    if (!parseGeneralImageCohortManifest(row.manifest)) refuse('stale');
    if (row.manifest.canarySelectionPolicy?.kind === 'representative') {
      if (row.selection?.status !== 'selected') refuse('stale');
      const canary = row.items.find(item => item.itemId === (row.selection?.status === 'selected' ? row.selection.receipt.chosenItemId : null));
      if (!canary || item.itemId !== canary.itemId && canary.state !== 'ready') refuse('stale');
    }
    if (row.ownerLeaseEpoch !== liveLeases.get(lease)!.ownerId || row.stopped || item.state !== 'queued' || sharedImageActiveItems(rows, collections) >= 2) refuse('stale');
    if (reservedBytes < minimumGeneralImageCohortOutputBytes(item.width, item.height, { preparationOverlay: row.manifest.method.definition.regionPreparation !== undefined })) refuse('quota');
    return snapshot(writeRow(updateItem(row, { ...item, state: 'working', revision: item.revision + 1, ...(taskId ? { taskId } : {}), reservedBytes, reservedBudget: budget, leaseEpoch: liveLeases.get(lease)!.ownerId }), rows, store, collections));
  });
}
async function markDispatched(input: GeneralImageCohortItemWrite, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot> {
  const request = { ...input, fence: { ...input.fence } };
  return runImageCohortTransaction(request.fence.projectId, 'readwrite', (incarnation, rows, store, _methods, collections) => {
    assertLease(lease, request.fence.cohortId);
    const row = requireRow(request.fence, incarnation, rows); const item = currentItem(row, request);
    if (!parseGeneralImageCohortManifest(row.manifest)) refuse('stale');
    if (item.leaseEpoch !== liveLeases.get(lease)!.ownerId || row.stopped || item.state !== 'working' || item.dispatched) refuse('stale');
    return snapshot(writeRow(updateItem(row, { ...item, revision: item.revision + 1, dispatched: true }), rows, store, collections));
  });
}
async function commitItem(input: GeneralImageCohortItemCommit, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot> {
  if (input.preparation !== undefined && !isIssuedGeneralImageMethodRegionPreparationSummary(input.preparation)) refuse('invalid');
  const request = { ...input, fence: { ...input.fence }, identity: input.identity ? parseGeneralImageCohortResultIdentity(input.identity) : null,
    retainedBudget: input.retainedBudget === undefined ? undefined : { ...input.retainedBudget },
    preparation: input.preparation === undefined ? undefined : parseGeneralImageMethodRegionPreparationSummary(input.preparation) ?? refuse('invalid') };
  if ((request.stillAuthorized !== undefined || request.preparation !== undefined) && typeof request.stillAuthorized !== 'function') refuse('invalid');
  if (request.preparationOverlayThumbnail !== undefined && request.preparation === undefined) refuse('invalid');
  if (request.retainedBudget !== undefined && (request.state === 'unresolved' || typeof request.stillAuthorized !== 'function'
    || !validBudget(request.retainedBudget) || request.retainedBudget.totalMicros !== request.retainedBudget.modelMicros + request.retainedBudget.imageMicros)) refuse('invalid');
  if (!['ready', 'needs-repair', 'unresolved'].includes(request.state) || request.reason !== undefined && (typeof request.reason !== 'string' || request.reason.length > 240)) refuse('invalid');
  assertLease(lease, request.fence.cohortId);
  const before = await readStored(request.fence.projectId, request.fence.cohortId);
  if (!before || !sameFence(before.fence, request.fence) || !parseGeneralImageCohortManifest(before.manifest)) refuse('stale');
  await verifyManifest(before);
  const oldItem = currentItem(before, request);
  if (request.preparation && !validStoredCohortPreparation(before.manifest, oldItem.itemId, request.preparation)) refuse('invalid');
  if (request.preparation && (await checkedPng(oldItem.sourcePng, oldItem.width, oldItem.height, oldItem.sourcePixelDigest)).pngDigest !== oldItem.sourcePngDigest) refuse('corrupt');
  const preparationOverlayThumbnail = await checkedThumbnail(request.preparationOverlayThumbnail);
  const preparationOverlayPngDigest = preparationOverlayThumbnail ? await sha256Bytes(new Uint8Array(await preparationOverlayThumbnail.arrayBuffer())) : null;
  const visualDigest = await digestGeneralImageCohortVisualRequirements(before.manifest.visualRequirements);
  let resultPng: Blob | null = null; let resultThumbnail: Blob | null = null;
  if (request.resultPng) {
    if (!request.identity || !validIdentity(before, oldItem, request.identity, visualDigest) || !digest(request.reviewReceiptId)) refuse('invalid');
    const checked = await checkedPng(request.resultPng, oldItem.width, oldItem.height, request.identity.candidatePixelDigest);
    if (checked.pngDigest !== request.identity.candidatePngDigest) refuse('invalid');
    resultPng = request.resultPng; resultThumbnail = await checkedThumbnail(request.resultThumbnail);
  } else if (request.identity || request.resultThumbnail || request.reviewReceiptId) refuse('invalid');
  if (request.state === 'ready' && (!resultPng || !sameStoredCohortPreparation(request.preparation, request.identity?.preparation))) refuse('invalid');
  const hasQuality = ['qualityEvidence', 'qualityReviewContext', 'qualityEvidenceOmission'].some(key => Object.hasOwn(input, key));
  if (hasQuality && (request.state !== 'ready' || !request.identity || !oldItem.taskId || typeof request.stillAuthorized !== 'function')) refuse('invalid');
  const quality = hasQuality ? await prepareFiniteQualityRetention(request, { taskId: oldItem.taskId!, sourcePixelDigest: oldItem.sourcePixelDigest, candidatePixelDigest: request.identity!.candidatePixelDigest, width: oldItem.width, height: oldItem.height, requirements: before.manifest.visualRequirements }, request.stillAuthorized).catch(() => refuse(request.stillAuthorized?.() === false ? 'stale' : 'invalid')) : {};
  return runImageCohortTransaction(request.fence.projectId, 'readwrite', (incarnation, rows, store, _methods, collections) => {
    assertLease(lease, request.fence.cohortId);
    const row = requireRow(request.fence, incarnation, rows); const item = currentItem(row, request);
    if (!parseGeneralImageCohortManifest(row.manifest)) refuse('stale');
    const authorized = request.stillAuthorized?.();
    if (item.leaseEpoch !== liveLeases.get(lease)!.ownerId || row.stopped || item.state !== 'working' || authorized === false
      || (request.retainedBudget !== undefined || request.preparation !== undefined) && authorized !== true) refuse('stale');
    if (request.state === 'ready' && !item.dispatched) refuse('invalid');
    const retained = request.retainedBudget;
    if (retained && (retained.modelMicros > item.reservedBudget.modelMicros || retained.imageMicros > item.reservedBudget.imageMicros
      || retained.totalMicros > item.reservedBudget.totalMicros || item.dispatched && retained.totalMicros < 1
      || request.state === 'ready' && retained.modelMicros < 1 || !item.dispatched && retained.totalMicros !== 0)) refuse('invalid');
    const next = accounted(updateItem(row, { ...item, state: request.state, revision: item.revision + 1, resultPng, resultThumbnail,
      ...(request.preparation ? { preparation: request.preparation, preparationOverlayThumbnail, preparationOverlayPngDigest } : {}),
      ...quality, identity: request.identity, reviewReceiptId: request.reviewReceiptId ?? null, reason: request.reason ?? null, reservedBytes: 0,
      reservedBudget: item.dispatched ? retained ?? item.reservedBudget : { ...ZERO_BUDGET } }));
    if (next.committedBytes - row.committedBytes > item.reservedBytes) refuse('quota');
    return snapshot(writeRow(next, rows, store, collections));
  });
}
async function stop(fenceInput: GeneralImageCohortFence, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot> {
  const fence = { ...fenceInput };
  return runImageCohortTransaction(fence.projectId, 'readwrite', (incarnation, rows, store, _methods, collections) => {
    assertLease(lease, fence.cohortId);
    const row = requireRow(fence, incarnation, rows);
    if (row.stopped) return snapshot(row);
    const { selectionReservedBytes: _selectionBytes, ...base } = row;
    const next = { ...base, stopped: true, ...(row.selection ? { selection: closeSelectingCohort(row.selection, 'stopped') } : {}), fence: { ...row.fence, generation: row.fence.generation + 1 }, items: row.items.map(item => item.state !== 'working' && item.state !== 'queued' ? item
      : { ...item, revision: item.revision + 1, state: 'unresolved' as const, reason: 'stopped', reservedBytes: 0,
        reservedBudget: item.dispatched ? item.reservedBudget : { ...ZERO_BUDGET } }) };
    return snapshot(writeRow(next, rows, store, collections));
  });
}
async function quarantineInflight(projectId: string, cohortId: string, lease: GeneralImageCohortLease): Promise<GeneralImageCohortSnapshot | null> {
  return runImageCohortTransaction(projectId, 'readwrite', (incarnation, rows, store, _methods, collections) => {
    assertLease(lease, cohortId);
    const row = rowFor(rows, projectId, cohortId);
    if (!row || !liveFence(row.fence, incarnation, rows)) return null;
    if (row.ownerLeaseEpoch === liveLeases.get(lease)!.ownerId || !row.items.some(item => item.state === 'working' || item.state === 'queued')) return snapshot(row);
    const { selectionReservedBytes: _selectionBytes, ...base } = row;
    const next = { ...base, stopped: true, ...(row.selection ? { selection: closeSelectingCohort(row.selection, 'transport-uncertain') } : {}), fence: { ...row.fence, generation: row.fence.generation + 1 }, items: row.items.map(item => item.state !== 'working' && item.state !== 'queued' ? item
      : { ...item, revision: item.revision + 1, state: 'unresolved' as const, reason: 'owner-released', reservedBytes: 0,
        reservedBudget: item.dispatched ? item.reservedBudget : { ...ZERO_BUDGET } }) };
    return snapshot(writeRow(next, rows, store, collections));
  });
}
const issuedPreparations = new WeakSet<object>();
async function isPreparationCurrent(preparation: GeneralImageCohortPreparation): Promise<boolean> {
  try {
    if (!issuedPreparations.has(preparation)) return false;
    return await runImageCohortTransaction(preparation.fence.projectId, 'readonly', (incarnation, rows) => {
      const row = requireRow(preparation.fence, incarnation, rows); const item = currentItem(row, preparation);
      return item.preparation !== undefined && sameStoredCohortPreparation(item.preparation, preparation.preparation)
        && (item.preparationOverlayPngDigest ?? null) === preparation.overlayPngDigest;
    });
  } catch { return false; }
}
async function readPreparation(input: GeneralImageCohortItemWrite): Promise<GeneralImageCohortPreparation | null> {
  const request = { fence: Object.freeze({ ...input.fence }), itemId: input.itemId, expectedRevision: input.expectedRevision };
  const row = await readStored(request.fence.projectId, request.fence.cohortId);
  if (!row || !sameFence(row.fence, request.fence)) return null;
  let item: StoredItem;
  try { item = currentItem(row, request); } catch { return null; }
  if (!item.preparation) return null;
  await verifyManifest(row);
  if (!validStoredCohortPreparation(row.manifest, item.itemId, item.preparation)
    || (await checkedPng(item.sourcePng, item.width, item.height, item.sourcePixelDigest)).pngDigest !== item.sourcePngDigest) refuse('corrupt');
  const overlayThumbnail = await checkedThumbnail(item.preparationOverlayThumbnail);
  const overlayPngDigest = overlayThumbnail ? await sha256Bytes(new Uint8Array(await overlayThumbnail.arrayBuffer())) : null;
  if (overlayPngDigest !== (item.preparationOverlayPngDigest ?? null)) refuse('corrupt');
  const preparation = parseGeneralImageMethodRegionPreparationSummary(item.preparation) ?? refuse('corrupt');
  const result = Object.freeze({ ...request, preparation, overlayThumbnail, overlayPngDigest });
  issuedPreparations.add(result);
  return await isPreparationCurrent(result) ? result : null;
}
async function readReadyResult(projectId: string, cohortId: string, itemId: string): Promise<GeneralImageCohortReadyResult | null> {
  const row = await readStored(projectId, cohortId); if (!row) return null;
  const item = row.items.find(item => item.itemId === itemId);
  if (item?.state !== 'ready' || !item.identity || !item.reviewReceiptId || !item.resultPng) return null;
  await verifyManifest(row);
  if ((await checkedPng(item.sourcePng, item.width, item.height, item.sourcePixelDigest)).pngDigest !== item.sourcePngDigest) refuse('corrupt');
  const visualDigest = await digestGeneralImageCohortVisualRequirements(row.manifest.visualRequirements);
  if (!validIdentity(row, item, item.identity, visualDigest) || (await checkedPng(item.resultPng, item.width, item.height, item.identity.candidatePixelDigest)).pngDigest !== item.identity.candidatePngDigest) refuse('corrupt');
  const result = { fence: row.fence, itemId, revision: item.revision, identity: item.identity, reviewReceiptId: item.reviewReceiptId, png: item.resultPng };
  return await isReadyResultCurrent(result) ? result : null;
}
async function isReadyResultCurrent(result: GeneralImageCohortReadyResult): Promise<boolean> {
  const row = await readStored(result.fence.projectId, result.fence.cohortId);
  const item = row?.items.find(item => item.itemId === result.itemId);
  return !!row && sameFence(row.fence, result.fence) && item?.state === 'ready' && item.revision === result.revision
    && item.reviewReceiptId === result.reviewReceiptId && JSON.stringify(item.identity) === JSON.stringify(result.identity);
}
async function markOpened(result: GeneralImageCohortReadyResult, lease: GeneralImageCohortLease): Promise<void> {
  const fence = { ...result.fence }; const identity = JSON.stringify(result.identity); const itemId = result.itemId;
  const revision = result.revision; const receipt = result.reviewReceiptId;
  await runImageCohortTransaction(fence.projectId, 'readwrite', (incarnation, rows, store, _methods, collections) => {
    assertLease(lease, fence.cohortId);
    const row = requireRow(fence, incarnation, rows); const item = currentItem(row, { fence, itemId, expectedRevision: revision });
    if (item.state !== 'ready' || item.reviewReceiptId !== receipt || JSON.stringify(item.identity) !== identity) refuse('stale');
    writeRow(updateItem(row, { ...item, opened: true }), rows, store, collections);
  });
}
async function deleteCohort(fence: GeneralImageCohortFence, lease: GeneralImageCohortLease): Promise<void> {
  await runImageCohortTransaction(fence.projectId, 'readwrite', (incarnation, rows, store, _methods, collections) => {
    assertLease(lease, fence.cohortId); const row = requireRow(fence, incarnation, rows);
    const quota = sharedImageQuotaUsage(rows.filter(value => !isRecord(value) || value.id !== row.id), collections);
    store.delete(row.id); store.put({ id: GENERAL_IMAGE_COHORT_QUOTA_ID, ...quota });
  });
}

export const generalImageCohortStore: GeneralImageCohortStorePort = Object.freeze({ captureProjectTicket, withLease, create, read, list, readSource, readSubsetOriginals, isSubsetOriginalsCurrent, readRepairSource, isRepairSourceCurrent, readPreparation, isPreparationCurrent,
  reserveSelection, recordSelection, reserveItem, markDispatched, commitItem, stop, quarantineInflight, readReadyResult, isReadyResultCurrent, markOpened, delete: deleteCohort });
