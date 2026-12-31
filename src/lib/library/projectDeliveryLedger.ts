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
 * (kept rule 2): nothing here is synced, archived or reported. A record with any field outside the schema is dropped
 * rather than repaired. Every project has a row of its own (`projectRows.ts`):
 * no limit on projects or photos drops a mark, and it goes with its project.
 */
import type { ControlledProjectExportResult } from './batchExport';
import { isStoredTime } from './localRecordList';
import { storedText, storeText } from '@/lib/platform/storedList';
import { photoReplacementEpoch } from './projectPhotoHead';
import { createProjectRows, type ProjectRowKey } from './projectRows';
import type { LibraryDocumentRef } from './types';

/** Until 29 December 2026 all projects shared this one localStorage list, which kept only the 24 delivered last. */
export const PROJECT_DELIVERY_LEDGER_KEY = 'gimpshop.projectDeliveryLedger.v1';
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
  if (entries.length === 0) return null;
  if (!entries.every(([id, witness]) => isToken(id) && typeof witness === 'string' && WITNESS.test(witness))) return null;
  return { projectId, projectCreatedAt, receiptId, at, heads: Object.freeze(Object.fromEntries(entries) as Record<string, string>) };
}

/** Both lists of marks; where both know a photo, the later delivery's mark stands. */
function joined(stored: ProjectDeliveryHeads | null, other: ProjectDeliveryHeads): ProjectDeliveryHeads {
  if (!stored) return other;
  const [earlier, later] = other.at >= stored.at ? [stored, other] : [other, stored];
  return Object.freeze({ ...later, heads: Object.freeze({ ...earlier.heads, ...later.heads }) });
}

/** The records of the old list; null when it is not one this build can read. */
function oldRecords(raw: string): ProjectDeliveryHeads[] | null {
  return oldList(raw)?.map(parseRecord).filter(record => record !== null) ?? null;
}
function oldList(raw: string): readonly unknown[] | null {
  let list: unknown;
  try { list = JSON.parse(raw); } catch { return null; }
  return typeof list === 'object' && list !== null && 'version' in list && list.version === 1 && 'projects' in list && Array.isArray(list.projects) ? list.projects : null;
}
/** The old list with these records and those of `raw` that only a newer version can read; null when it would be empty. */
function oldListWith(records: readonly ProjectDeliveryHeads[], raw: string | null): string | null {
  const projects = [...records, ...(raw === null ? null : oldList(raw))?.filter(record => parseRecord(record) === null) ?? []];
  return projects.length ? JSON.stringify({ version: 1, projects }) : null;
}

const marks = createProjectRows<ProjectDeliveryHeads>({
  kind: 'delivered', parse: parseRecord,
  old: {
    key: PROJECT_DELIVERY_LEDGER_KEY,
    entries: raw => oldRecords(raw)?.map(value => ({ project: { projectId: value.projectId, projectCreatedAt: value.projectCreatedAt }, value })) ?? null,
    left: raw => oldListWith([], raw),
    join: joined,
  },
});

/**
 * The project's delivered heads, or null for a project (or an earlier project with the same id) never delivered here.
 * Undefined while they are being read, or when they cannot be: that is not "never delivered".
 */
export function readProjectDeliveryHeads(projectId: string, projectCreatedAt: number): ProjectDeliveryHeads | null | undefined {
  return marks.read({ projectId, projectCreatedAt });
}
/** The same, once read. */
export const loadProjectDeliveryHeads = (project: ProjectRowKey) => marks.load(project);

function recordOf(input: ProjectDeliveryHeadsInput): ProjectDeliveryHeads | null {
  if (typeof input !== 'object' || input === null) return null;
  const keys = Object.keys(input);
  if (keys.length !== 6 || !['projectId', 'projectCreatedAt', 'receiptId', 'at', 'heads', 'delivered'].every(key => keys.includes(key))) return null;
  const { projectId, projectCreatedAt, receiptId, at, heads, delivered } = input;
  if (!(heads instanceof Map) || !Array.isArray(delivered) || delivered.length === 0) return null;
  if (!delivered.every(id => heads.has(id))) return null;
  return parseRecord({ projectId, projectCreatedAt, receiptId, at, heads: Object.fromEntries(delivered.map(id => [id, heads.get(id)])) });
}

/**
 * For a page that is closing: a row may not be stored in time, so the marks are left at once in the old shared list,
 * from where the next read takes them over.
 */
export function leaveProjectDeliveryHeads(input: ProjectDeliveryHeadsInput): boolean {
  const record = recordOf(input), raw = storedText(PROJECT_DELIVERY_LEDGER_KEY);
  const left = raw === null ? [] : oldRecords(raw);
  if (record === null || left === null) return false;
  const isSame = (entry: ProjectDeliveryHeads) => entry.projectId === record.projectId && entry.projectCreatedAt === record.projectCreatedAt;
  const records = [joined(left.find(isSame) ?? null, record), ...left.filter(entry => !isSame(entry))];
  return storeText(PROJECT_DELIVERY_LEDGER_KEY, oldListWith(records, raw), true);
}

/**
 * Merges the delivered photos' witnesses onto the project's earlier heads.
 * Resolves to whether the marks are stored; a refused write never throws into the export.
 */
export async function recordProjectDeliveryHeads(input: ProjectDeliveryHeadsInput): Promise<boolean> {
  const record = recordOf(input);
  return record !== null && marks.change(record, stored => stored ? { ...record, heads: Object.freeze({ ...stored.heads, ...record.heads }) } : record);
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
export async function recordWatchedFolderDelivery(input: WatchedFolderDeliveryInput): Promise<boolean> {
  const { projectId, projectCreatedAt, refs, at } = input;
  const record = parseRecord({ projectId, projectCreatedAt, receiptId: WATCHED_FOLDER_DELIVERY_ID, at, heads: Object.fromEntries(captureDeliveryHeads(refs)) });
  return record !== null && marks.change(record, stored => stored
    ? { ...stored, at: Math.max(at, stored.at), heads: Object.freeze({ ...stored.heads, ...record.heads }) } : record);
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

/** Marks read, or changed here or in another tab. */
export function subscribeProjectDeliveryLedger(listener: () => void): () => void {
  return marks.subscribe(listener);
}
