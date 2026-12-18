/**
 * Writes one export into the project record (ADR draft-ps-m8-record): an `exported` row per file written, then one
 * `export-finished` row. Runs after the export has settled and swallows every failure, so an export is never failed,
 * delayed or reported differently because of its record. Nothing here imports the record at run time; the caller
 * passes the record in, so this file loads with the export workflow without the record's chunk.
 */
import { sha256Text, type Sha256Hex } from '@/lib/automation/core/digest';
import type { ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';
import { exportAccount, type SettledExportResult } from './exportAccount';
import type { ExportTee } from './exportTee';

/**
 * What an `exported` row keeps of a file's name. `'name'` keeps the name as written, on this device only (owner
 * decision pending: see the ADR draft). `'digest'` keeps `sha256:` and the hex digest of the name instead; changing
 * this one value is the whole switch, and readers show a photo without its file name when they meet a digest.
 */
export const EXPORT_FILE_NAMES_KEPT: 'name' | 'digest' = 'name';
export const EXPORT_FILE_NAME_DIGEST_PREFIX = 'sha256:';
const FILE_NAME_DIGEST_DOMAIN = 'gimpshop.record.export-file-name.v1';

/** The value an `exported` row stores for `fileName`. */
export async function storedExportFileName(fileName: string, kept: 'name' | 'digest' = EXPORT_FILE_NAMES_KEPT): Promise<string> {
  return kept === 'name' ? fileName : EXPORT_FILE_NAME_DIGEST_PREFIX + await sha256Text(fileName, { domain: FILE_NAME_DIGEST_DOMAIN });
}

export interface ExportRecordPort { appendEvent(event: unknown): Promise<{ readonly ok: boolean }> }
export type ExportContentKeys = (project: ProjectKeyV1, photoIds: readonly string[]) => Promise<ReadonlyMap<string, Sha256Hex | null>>;

/** Every photo: null, which never matches, so "changed" stays exactly as the delivery ledger says. */
export const NO_EXPORT_CONTENT_KEYS: ExportContentKeys = async (_project, photoIds) => new Map(photoIds.map(id => [id, null]));

/**
 * A photo's key is its kept result's output digest, and only when exactly one of its `photoLatest` rows is kept with
 * a digest; none, several, or any unreadable row in the read gives null.
 */
export function exportContentKeysFromRecord(db: () => Promise<Pick<ProjectRecordDb, 'readPhotoLatest'>>): ExportContentKeys {
  return async (project, photoIds) => {
    const keys = new Map<string, Sha256Hex | null>(photoIds.map(id => [id, null]));
    const read = await (await db()).readPhotoLatest(project);
    if (read.unreadable > 0 || read.truncated) return keys;
    const digests = new Map<string, Sha256Hex[]>();
    for (const row of read.rows) {
      if (!row.kept?.outputDigest || !keys.has(row.refId)) continue;
      digests.set(row.refId, [...digests.get(row.refId) ?? [], row.kept.outputDigest]);
    }
    for (const [id, found] of digests) if (found.length === 1) keys.set(id, found[0]!);
    return keys;
  };
}

type Destination = 'downloads' | 'folder' | 'zip';
type Outcome = 'completed' | 'stopped' | 'unconfirmed';

/** Rows appended between yields to the page, so a 5,000-photo export does not hold the main thread. */
const ROWS_PER_SLICE = 25;
const yieldToPage = () => new Promise<void>(resolve => { setTimeout(resolve, 0); });

const listeners = new Set<() => void>();
/** Called after each export's rows are written (or given up on), so a reader can read again. */
export function subscribeExportRecord(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function writeExportRecord(input: {
  readonly port: () => Promise<ExportRecordPort>;
  readonly project: ProjectKeyV1;
  readonly receiptId: string;
  readonly destination: Destination;
  readonly outcome: Outcome;
  readonly projectPhotoIds: readonly string[];
  readonly askedIds: readonly string[];
  readonly result: SettledExportResult | null;
  readonly tee: ExportTee;
  readonly contentKeys: Promise<ReadonlyMap<string, Sha256Hex | null>>;
}): Promise<void> {
  try {
    const { project, receiptId } = input;
    const [{ files, handedOff }, keys, port] = await Promise.all([
      input.tee.settle(),
      input.contentKeys.catch(() => new Map<string, Sha256Hex | null>()),
      input.port(),
    ]);
    const account = exportAccount(input.projectPhotoIds, input.askedIds, new Set(handedOff), input.result);
    const written = new Set(account.written);
    const base = { projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, actor: 'person', jobId: null } as const;
    let rows = 0;
    let tried = 0;
    for (const file of files) {
      if (!written.has(file.photoId)) continue;
      // One row per photo: the account lists a photo once even if a broken writer handed it off twice.
      written.delete(file.photoId);
      if (tried > 0 && tried % ROWS_PER_SLICE === 0) await yieldToPage();
      tried += 1;
      try {
        const appended = await port.appendEvent({
          ...base, refId: file.photoId, type: 'exported', receiptId, fileName: await storedExportFileName(file.fileName),
          fileDigest: file.fileDigest, fileByteLength: file.fileByteLength, contentKey: keys.get(file.photoId) ?? null,
        });
        if (appended.ok) rows += 1;
      } catch {
        // A refused or failed row does not stop the others; it counts in `unhashed` below.
      }
    }
    await port.appendEvent({
      ...base, refId: null, type: 'export-finished', receiptId, destination: input.destination, outcome: input.outcome,
      inProject: account.inProject, asked: account.asked, written: account.written.length, failed: account.failed.length,
      notReached: account.notReached.length, leftOut: account.leftOut.length, unhashed: account.written.length - rows,
    });
  } catch {
    // The record is a by-product of the export; losing it changes nothing the person was told.
  } finally {
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* a reader's failure is the reader's */ }
    }
  }
}
