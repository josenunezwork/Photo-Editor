/**
 * Which head of each photo a project last delivered, so Project Detail can say
 * which photos changed or are new since the last export. It sits beside the
 * scalar export receipts in `projectExportActivity.ts` (linked by receipt id)
 * and holds only what those cannot: per photo, a short hash of the photo's
 * head identity at export time.
 *
 * The witness hashes non-sensitive head fields only (source kind, tile id,
 * add time and revision, replacement epoch, version count, dimensions). The
 * store never holds pixels, titles, file or folder names, paths, handles or
 * error text. It is strictly local (kept rule 2): nothing here is synced,
 * archived or reported. The envelope is versioned; a record with any field
 * outside the schema is dropped rather than repaired. Retention: the
 * {@link PROJECT_DELIVERY_PROJECT_LIMIT} most recently delivered projects and
 * at most {@link PROJECT_DELIVERY_PHOTO_LIMIT} photos per project.
 */
import type { ControlledProjectExportResult } from './batchExport';
import { photoReplacementEpoch } from './projectPhotoHead';
import type { LibraryDocumentRef } from './types';

export const PROJECT_DELIVERY_LEDGER_KEY = 'gimpshop.projectDeliveryLedger.v1';
export const PROJECT_DELIVERY_PROJECT_LIMIT = 24;
export const PROJECT_DELIVERY_PHOTO_LIMIT = 5_000;
const ENVELOPE_VERSION = 1;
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

/** A short, stable hash of the photo's head identity. Editorial metadata (rating, flag, notes, opens) is not part of it. */
export function photoDeliveryHeadWitness(ref: LibraryDocumentRef): string {
  const { source } = ref;
  const identity = [
    source.kind,
    source.kind === 'snapshot' ? `${source.tileDocumentId}|${source.fidelity ?? ''}` : source.kind === 'placeholder' ? source.reason : '',
    ref.addedAt,
    ref.revisionAtAdd ?? '',
    photoReplacementEpoch(ref),
    ref.versions?.length ?? 0,
    `${ref.width}:${ref.height}`,
  ].join('\u0000');
  return hash(identity, 0x811c9dc5).toString(36) + hash(identity, 0x9e3779b9).toString(36);
}

export function captureDeliveryHeads(refs: readonly LibraryDocumentRef[]): Map<string, string> {
  return new Map(refs.map(ref => [ref.id, photoDeliveryHeadWitness(ref)]));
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

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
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
  if (!isToken(projectId) || !isToken(receiptId) || !isTime(projectCreatedAt) || !isTime(at)) return null;
  if (typeof heads !== 'object' || heads === null || Array.isArray(heads)) return null;
  const entries = Object.entries(heads as Record<string, unknown>);
  if (entries.length === 0 || entries.length > PROJECT_DELIVERY_PHOTO_LIMIT) return null;
  if (!entries.every(([id, witness]) => isToken(id) && typeof witness === 'string' && WITNESS.test(witness))) return null;
  return { projectId, projectCreatedAt, receiptId, at, heads: Object.freeze(Object.fromEntries(entries) as Record<string, string>) };
}

function storage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

const EMPTY: readonly ProjectDeliveryHeads[] = Object.freeze([]);

function decode(raw: string | null): readonly ProjectDeliveryHeads[] {
  if (!raw) return EMPTY;
  try {
    const envelope = JSON.parse(raw) as unknown;
    if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) return EMPTY;
    const { version, projects } = envelope as { version?: unknown; projects?: unknown };
    if (version !== ENVELOPE_VERSION || !Array.isArray(projects)) return EMPTY;
    const seen = new Set<string>();
    const valid: ProjectDeliveryHeads[] = [];
    for (const entry of projects) {
      const record = parseRecord(entry);
      if (!record || seen.has(record.projectId)) continue;
      seen.add(record.projectId);
      valid.push(record);
    }
    return valid.sort((a, b) => b.at - a.at).slice(0, PROJECT_DELIVERY_PROJECT_LIMIT);
  } catch {
    return EMPTY;
  }
}

let cache: { raw: string | null; records: readonly ProjectDeliveryHeads[] } = { raw: null, records: EMPTY };
const listeners = new Set<() => void>();

function readAll(): readonly ProjectDeliveryHeads[] {
  let raw: string | null = null;
  try { raw = storage()?.getItem(PROJECT_DELIVERY_LEDGER_KEY) ?? null; }
  catch { raw = null; }
  if (raw !== cache.raw) cache = { raw, records: decode(raw) };
  return cache.records;
}

/** The project's delivered heads, or null for a project (or an earlier project with the same id) never delivered here. */
export function readProjectDeliveryHeads(projectId: string, projectCreatedAt: number): ProjectDeliveryHeads | null {
  return readAll().find(record => record.projectId === projectId && record.projectCreatedAt === projectCreatedAt) ?? null;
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
  const all = readAll();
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
  const records = [record, ...all.filter(entry => entry.projectId !== projectId)]
    .sort((a, b) => b.at - a.at).slice(0, PROJECT_DELIVERY_PROJECT_LIMIT);
  if (!records.includes(record)) return false;
  try {
    const target = storage();
    if (!target) return false;
    target.setItem(PROJECT_DELIVERY_LEDGER_KEY, JSON.stringify({ version: ENVELOPE_VERSION, projects: records }));
  } catch {
    return false;
  }
  for (const listener of [...listeners]) listener();
  return true;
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
    } else if (delivered !== photoDeliveryHeadWitness(ref)) {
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
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === PROJECT_DELIVERY_LEDGER_KEY) listener();
  };
  const target = typeof window === 'undefined' ? null : window;
  target?.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    target?.removeEventListener('storage', onStorage);
  };
}
