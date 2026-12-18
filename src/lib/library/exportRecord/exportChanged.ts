/**
 * Reads the record's export rows for the page (ADR draft-ps-m8-record): the last export and its files, and which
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

interface ExportedRow { readonly seq: number; readonly refId: string; readonly receiptId: string; readonly fileName: string; readonly contentKey: string | null }
interface FinishedRow extends ExportFinishedPayloadV1 { readonly seq: number; readonly at: number }

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null;
const isSeq = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const isCount = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// The record's decoder has already checked these rows; this only keeps a wrong row from reaching the page as one.
function exportedRow(value: unknown): ExportedRow | null {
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
