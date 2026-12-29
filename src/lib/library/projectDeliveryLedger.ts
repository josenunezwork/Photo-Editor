/**
 * Which head of each photo a project last delivered, so Project Detail can say
 * which photos changed or are new since the last export. It sits beside the
 * scalar export receipts in `projectExportActivity.ts` (linked by receipt id)
 * and holds only what those cannot: per photo, a short hash of the photo's
 * head identity at export time.
 *
 * The witness hashes non-sensitive head fields (source kind, tile id, add time
 * and revision, replacement epoch, version count, dimensions), and for the
 * ledger also the photo's title and product number, so that a rename marks it
 * changed since the last export. The store holds only the short hash — never pixels, titles,
 * SKUs, file or folder names, paths, handles or error text. It is strictly local
 * (kept rule 2): nothing here is synced, archived or reported. The envelope is versioned; a record with any field
 * outside the schema is dropped rather than repaired. Retention: the
 * {@link PROJECT_DELIVERY_PROJECT_LIMIT} most recently delivered projects and
 * at most {@link PROJECT_DELIVERY_PHOTO_LIMIT} photos per project.
 */
import type { ControlledProjectExportResult } from './batchExport';
import { createLocalRecordList, isStoredTime, newestRecords } from './localRecordList';
import { photoReplacementEpoch } from './projectPhotoHead';
import type { LibraryDocumentRef } from './types';

export const PROJECT_DELIVERY_LEDGER_KEY = 'gimpshop.projectDeliveryLedger.v1';
export const PROJECT_DELIVERY_PROJECT_LIMIT = 24;
export const PROJECT_DELIVERY_PHOTO_LIMIT = 5_000;
// Library and receipt ids are generated tokens; slashes, backslashes, spaces and other path characters never appear.
const TOKEN = /^[A-Za-z0-9._:-]{1,128}$/;
const WITNESS = /^[0-9a-z]{1,16}$/;
const RECORD_KEYS = ['projectId', 'projectCreatedAt', 'receiptId', 'at', 'heads'] as const;

export interface ProjectDeliveryHeads {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  /** The export receipt that last delivered at least one photo. */
  readonly receiptId: string;
  readonly at: number;
  /** Photo id → head witness at the time that photo was last delivered. */
  readonly heads: Readonly<Record<string, string>>;
}

export interface ProjectDeliveryHeadsInput {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly receiptId: string;
  readonly at: number;
  /** Witnesses captured when the export started, for every photo it was asked to deliver. */
  readonly heads: ReadonlyMap<string, string>;
  /** Photos the export actually delivered; only these update the ledger. */
  readonly delivered: readonly string[];
}

export interface ProjectDeliveryState {
  readonly lastReceiptId: string | null;
  readonly lastDeliveredAt: number | null;
  /** Edited, replaced, re-kept or newly added photos, in the order given. */
  readonly changedOrNew: readonly LibraryDocumentRef[];
  readonly unchangedExportedCount: number;
  readonly neverExportedCount: number;
}

function hash(text: string, seed: number): number {
  let value = seed >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value >>> 0;
}

function headIdentity(ref: LibraryDocumentRef): readonly (string | number)[] {
  const { source } = ref;
  return [
    source.kind,
    source.kind === 'snapshot' ? `${source.tileDocumentId}|${source.fidelity ?? ''}` : source.kind === 'placeholder' ? source.reason : '',
    ref.addedAt,
    ref.revisionAtAdd ?? '',
    photoReplacementEpoch(ref),
    ref.versions?.length ?? 0,
    `${ref.width}:${ref.height}`,
  ];
}

function witnessOf(parts: readonly (string | number)[]): string {
  const identity = parts.join('\u0000');
  return hash(identity, 0x811c9dc5).toString(36) + hash(identity, 0x9e3779b9).toString(36);
}

/** A short, stable hash of the photo's head identity. Editorial metadata (name, product, rating, flag, notes, opens) is not part of it. */
export function photoDeliveryHeadWitness(ref: LibraryDocumentRef): string {
  return witnessOf(headIdentity(ref));
}

/** The same with what a file is named by: the photo's title and product number. */
export function photoDeliveredWitness(ref: LibraryDocumentRef): string {
  return witnessOf([...headIdentity(ref), ref.title, ref.product?.sku ?? '']);
}

/**
 * Whether the photo is still as it was delivered. An entry from before names counted holds only the head: it stays
 * good, so no project looks changed because the app was updated.
 */
export function isAsDelivered(ref: LibraryDocumentRef, delivered: string | undefined): boolean {
  return delivered !== undefined && (delivered === photoDeliveredWitness(ref) || delivered === photoDeliveryHeadWitness(ref));
}

export function captureDeliveryHeads(refs: readonly LibraryDocumentRef[]): Map<string, string> {
  return new Map(refs.map(ref => [ref.id, photoDeliveredWitness(ref)]));
}

type SettledExport = Pick<ControlledProjectExportResult, 'termination' | 'unrequested' | 'summary' | 'delivery'>;

/**
 * Photos an export is known to have delivered. Folder and ZIP exports report
 * them; browser downloads count only when the run accounted for every photo,
 * because a stopped download run does not say which photos were requested.
 */
export function deliveredPhotoIds(documents: readonly LibraryDocumentRef[], result: SettledExport): string[] {
  if (result.delivery) return [...result.delivery.written];
  if (result.termination !== 'completed' || result.unrequested !== 0) return [];
  const failed = new Set(result.summary.failed.map(failure => failure.id));
  return documents.filter(ref => !failed.has(ref.id)).map(ref => ref.id);
}

function isToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value);
}

function parseRecord(value: unknown): ProjectDeliveryHeads | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== RECORD_KEYS.length || !keys.every(key => (RECORD_KEYS as readonly string[]).includes(key))) return null;
  const { projectId, projectCreatedAt, receiptId, at, heads } = record;
  if (!isToken(projectId) || !isToken(receiptId) || !isStoredTime(projectCreatedAt) || !isStoredTime(at)) return null;
  if (typeof heads !== 'object' || heads === null || Array.isArray(heads)) return null;
  const entries = Object.entries(heads as Record<string, unknown>);
  if (entries.length === 0 || entries.length > PROJECT_DELIVERY_PHOTO_LIMIT) return null;
  if (!entries.every(([id, witness]) => isToken(id) && typeof witness === 'string' && WITNESS.test(witness))) return null;
  return { projectId, projectCreatedAt, receiptId, at, heads: Object.freeze(Object.fromEntries(entries) as Record<string, string>) };
}

const storedLedger = createLocalRecordList({
  key: PROJECT_DELIVERY_LEDGER_KEY, field: 'projects', limit: PROJECT_DELIVERY_PROJECT_LIMIT,
  parse: parseRecord, identity: record => record.projectId,
});

/** The project's delivered heads, or null for a project (or an earlier project with the same id) never delivered here. */
export function readProjectDeliveryHeads(projectId: string, projectCreatedAt: number): ProjectDeliveryHeads | null {
  return storedLedger.read().find(record => record.projectId === projectId && record.projectCreatedAt === projectCreatedAt) ?? null;
}

/**
 * Merges the delivered photos' witnesses onto the project's earlier heads.
 * Returns whether the record is stored; a refused write never throws into the export.
 */
export function recordProjectDeliveryHeads(input: ProjectDeliveryHeadsInput): boolean {
  if (typeof input !== 'object' || input === null) return false;
  const keys = Object.keys(input);
  if (keys.length !== 6 || !['projectId', 'projectCreatedAt', 'receiptId', 'at', 'heads', 'delivered'].every(key => keys.includes(key))) return false;
  const { projectId, projectCreatedAt, receiptId, at, heads, delivered } = input;
  if (!(heads instanceof Map) || !Array.isArray(delivered) || delivered.length === 0) return false;
  const all = storedLedger.read();
  const previous = all.find(record => record.projectId === projectId);
  const merged: Record<string, string> = previous && previous.projectCreatedAt === projectCreatedAt ? { ...previous.heads } : {};
  for (const id of delivered) {
    const witness = heads.get(id);
    if (witness === undefined) return false;
    // Re-inserting moves the photo to the newest position, so the cap below drops the stalest photos.
    delete merged[id];
    merged[id] = witness;
  }
  const entries = Object.entries(merged);
  const record = parseRecord({ projectId, projectCreatedAt, receiptId, at,
    heads: Object.fromEntries(entries.slice(Math.max(0, entries.length - PROJECT_DELIVERY_PHOTO_LIMIT))) });
  if (!record) return false;
  const records = newestRecords([record, ...all.filter(entry => entry.projectId !== projectId)], PROJECT_DELIVERY_PROJECT_LIMIT);
  if (!records.includes(record)) return false;
  return storedLedger.write(records);
}

/**
 * Stands in for a receipt id when a watched folder's kept files are the project's first delivery here.
 * It names no export receipt, so nothing that looks receipts up by id finds one.
 */
export const WATCHED_FOLDER_DELIVERY_ID = 'watched-folder';

export interface WatchedFolderDeliveryInput {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  /** The photos whose kept file a watched folder just wrote, at the head that was written. */
  readonly refs: readonly LibraryDocumentRef[];
  readonly at: number;
}

/**
 * Files a watched folder writes are deliveries too: merges those photos' witnesses onto the project's
 * delivered heads, as an export does, so they leave "changed since the last export". The project's
 * last receipt id is kept; no receipt is made for the folder.
 */
export function recordWatchedFolderDelivery(input: WatchedFolderDeliveryInput): boolean {
  const { projectId, projectCreatedAt, refs, at } = input;
  if (refs.length === 0) return false;
  const previous = readProjectDeliveryHeads(projectId, projectCreatedAt);
  return recordProjectDeliveryHeads({
    projectId, projectCreatedAt, receiptId: previous?.receiptId ?? WATCHED_FOLDER_DELIVERY_ID,
    at: Math.max(at, previous?.at ?? 0), heads: captureDeliveryHeads(refs), delivered: refs.map(ref => ref.id),
  });
}

/** Pure: compares the project's current photos with the heads last delivered. */
export function diffProjectDeliveryState(
  documents: readonly LibraryDocumentRef[],
  ledger: ProjectDeliveryHeads | null,
): ProjectDeliveryState {
  const changedOrNew: LibraryDocumentRef[] = [];
  let unchangedExportedCount = 0;
  let neverExportedCount = 0;
  for (const ref of documents) {
    const delivered = ledger?.heads[ref.id];
    if (delivered === undefined) {
      neverExportedCount += 1;
      changedOrNew.push(ref);
    } else if (!isAsDelivered(ref, delivered)) {
      changedOrNew.push(ref);
    } else {
      unchangedExportedCount += 1;
    }
  }
  return {
    lastReceiptId: ledger?.receiptId ?? null, lastDeliveredAt: ledger?.at ?? null,
    changedOrNew, unchangedExportedCount, neverExportedCount,
  };
}

/** Same-tab changes notify directly; other tabs arrive through the storage event. */
export function subscribeProjectDeliveryLedger(listener: () => void): () => void {
  return storedLedger.subscribe(listener);
}
