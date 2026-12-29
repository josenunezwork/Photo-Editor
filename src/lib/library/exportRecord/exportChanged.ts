/**
 * Reads the record's export rows for the page (ADR 0307): the last export and its files, and which
 * photos would come out the same as they were last written. Pure, and with no run-time import from the record, so
 * the catalogue band can filter its "Export N Changed" count without loading the record's chunk.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { ExportFinishedPayloadV1 } from '@/lib/automation/project/record/exportEvents';

export interface LastExport {
  readonly receiptId: string;
  readonly at: number;
  readonly destination: string;
  readonly outcome: string;
  readonly counts: ExportFinishedPayloadV1;
  /** In the order the export wrote them. `fileName` may be a digest (see `EXPORT_FILE_NAMES_KEPT`). */
  readonly files: readonly { readonly photoId: string; readonly fileName: string }[];
}

/** Recorded file names inside one export directory (flat `''`, preset folder `Large`, or subfolder `Large/SKU-1`). */
export interface ExportDirectoryWrittenNames {
  /** Photo id -> distinct non-digest basenames written for that photo in this directory, newest first. */
  readonly byPhoto: ReadonlyMap<string, readonly string[]>;
  /** Normalized basename (`NFC` + lowercase) -> photo id that most recently wrote that file in this directory. */
  readonly latestOwnerByName: ReadonlyMap<string, string>;
  /**
   * Normalized basenames more than one photo has written in this directory. A record from before the export record kept
   * real written names holds the planned name for a `keep-both` rename, so the file under such a name may be another
   * photo's: no photo reuses it, and no other name is planned onto it.
   */
  readonly sharedNames: ReadonlySet<string>;
}

/** Last written file names from the project's export record, grouped by normalized directory path (`''` for flat). */
export type ExportWrittenNames = ReadonlyMap<string, ExportDirectoryWrittenNames>;

const DIGEST_PREFIX = 'sha256:';
const nameKey = (value: string): string => value.normalize('NFC').toLowerCase();

export interface ExportedRow { readonly seq: number; readonly refId: string; readonly receiptId: string; readonly fileName: string; readonly contentKey: string | null }
interface FinishedRow extends ExportFinishedPayloadV1 { readonly seq: number; readonly at: number }

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null;
const isSeq = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const isCount = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// The record's decoder has already checked these rows; this only keeps a wrong row from reaching the page as one.
export function exportedRow(value: unknown): ExportedRow | null {
  if (!isObject(value) || value.type !== 'exported' || !isSeq(value.seq) || typeof value.refId !== 'string'
    || typeof value.receiptId !== 'string' || typeof value.fileName !== 'string'
    || (value.contentKey !== null && typeof value.contentKey !== 'string')) return null;
  return value as unknown as ExportedRow;
}

function finishedRow(value: unknown): FinishedRow | null {
  if (!isObject(value) || value.type !== 'export-finished' || !isSeq(value.seq) || !isCount(value.at) || typeof value.receiptId !== 'string'
    || typeof value.destination !== 'string' || typeof value.outcome !== 'string'
    || !['inProject', 'asked', 'written', 'failed', 'notReached', 'leftOut', 'unhashed'].every(key => isCount(value[key]))) return null;
  return value as unknown as FinishedRow;
}

/** The newest `export-finished` row and the files written under its receipt; null when there is none. */
export function lastExportOf(exported: readonly unknown[], finished: readonly unknown[]): LastExport | null {
  let newest: FinishedRow | null = null;
  for (const value of finished) {
    const row = finishedRow(value);
    if (row && (!newest || row.seq > newest.seq)) newest = row;
  }
  if (!newest) return null;
  const { receiptId } = newest;
  const files = exported.map(exportedRow).filter((row): row is ExportedRow => row !== null && row.receiptId === receiptId)
    .sort((a, b) => a.seq - b.seq).map(row => ({ photoId: row.refId, fileName: row.fileName }));
  const { destination, outcome, inProject, asked, written, failed, notReached, leftOut, unhashed } = newest;
  const counts: ExportFinishedPayloadV1 = {
    receiptId, destination: destination as ExportFinishedPayloadV1['destination'], outcome: outcome as ExportFinishedPayloadV1['outcome'],
    inProject, asked, written, failed, notReached, leftOut, unhashed,
  };
  return { receiptId, at: newest.at, destination, outcome, counts, files };
}

/**
 * Photos whose newest `exported` row has a non-null content key equal to their content key now. A null on either
 * side never matches: an unknown key keeps the photo "changed", exactly as the delivery ledger alone would.
 */
export function sameContentIds(exported: readonly unknown[], now: ReadonlyMap<string, Sha256Hex | null>): ReadonlySet<string> {
  const newest = new Map<string, ExportedRow>();
  for (const value of exported) {
    const row = exportedRow(value);
    const held = row ? newest.get(row.refId) : undefined;
    if (row && (!held || row.seq > held.seq)) newest.set(row.refId, row);
  }
  const same = new Set<string>();
  for (const [id, row] of newest) {
    const key = now.get(id);
    if (row.contentKey !== null && key !== null && key !== undefined && row.contentKey === key) same.add(id);
  }
  return same;
}

/** `changedOrNew` without the photos that would come out the same; the same array when there are none. */
export function withoutSameContent<T extends { readonly id: string }>(changedOrNew: readonly T[], same: ReadonlySet<string>): readonly T[] {
  return same.size === 0 ? changedOrNew : changedOrNew.filter(entry => !same.has(entry.id));
}

/** Photo ids recorded as exported under each receipt id, including interrupted exports with no `export-finished` row. */
export function exportedIdsByReceipt(exported: readonly unknown[]): ReadonlyMap<string, ReadonlySet<string>> {
  const byReceipt = new Map<string, Set<string>>();
  for (const value of exported) {
    const row = exportedRow(value);
    if (!row) continue;
    let ids = byReceipt.get(row.receiptId);
    if (!ids) byReceipt.set(row.receiptId, ids = new Set());
    ids.add(row.refId);
  }
  return byReceipt;
}

/**
 * Each photo's recorded file names across every export, grouped by normalized directory path (`''` for flat exports,
 * `'large'` for a preset folder `Large/`, `'large/sku-1'` for a preset with a subfolder). Skips digest values
 * (`sha256:`), and tracks which photo most recently wrote each file name so Export Changed reuses each photo's own
 * file and never assigns another photo's file name on disk.
 */
export function lastWrittenNamesOf(exported: readonly unknown[]): ExportWrittenNames {
  const rows = exported.map(exportedRow)
    .filter((row): row is ExportedRow => row !== null && row.fileName.length > 0 && !row.fileName.startsWith(DIGEST_PREFIX))
    .sort((a, b) => a.seq - b.seq);
  const buckets = new Map<string, {
    byPhoto: Map<string, { names: string[]; keys: string[] }>;
    latestOwnerByName: Map<string, string>;
    sharedNames: Set<string>;
  }>();
  for (const row of rows) {
    const slash = row.fileName.lastIndexOf('/');
    const dir = slash < 0 ? '' : row.fileName.slice(0, slash);
    const base = slash < 0 ? row.fileName : row.fileName.slice(slash + 1);
    if (!base) continue;
    const dirKey = nameKey(dir);
    const baseKey = nameKey(base);
    let bucket = buckets.get(dirKey);
    if (!bucket) {
      bucket = { byPhoto: new Map(), latestOwnerByName: new Map(), sharedNames: new Set() };
      buckets.set(dirKey, bucket);
    }
    const previousOwner = bucket.latestOwnerByName.get(baseKey);
    if (previousOwner !== undefined && previousOwner !== row.refId) bucket.sharedNames.add(baseKey);
    bucket.latestOwnerByName.set(baseKey, row.refId);
    let entry = bucket.byPhoto.get(row.refId);
    if (!entry) {
      entry = { names: [], keys: [] };
      bucket.byPhoto.set(row.refId, entry);
    }
    const existingIndex = entry.keys.indexOf(baseKey);
    if (existingIndex >= 0) {
      entry.names.splice(existingIndex, 1);
      entry.keys.splice(existingIndex, 1);
    }
    entry.names.push(base);
    entry.keys.push(baseKey);
  }
  const result = new Map<string, ExportDirectoryWrittenNames>();
  for (const [dirKey, bucket] of buckets) {
    const byPhoto = new Map<string, readonly string[]>();
    for (const [photoId, entry] of bucket.byPhoto) {
      byPhoto.set(photoId, [...entry.names].reverse());
    }
    result.set(dirKey, { byPhoto, latestOwnerByName: bucket.latestOwnerByName, sharedNames: bucket.sharedNames });
  }
  return result;
}
