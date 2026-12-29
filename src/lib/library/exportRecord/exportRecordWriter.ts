/**
 * Writes one export into the project record (ADR 0307): an `exported` row per file written, then one
 * `export-finished` row. Runs after the export has settled and swallows every failure, so an export is never failed,
 * delayed or reported differently because of its record. Nothing here imports the record at run time; the caller
 * passes the record in, so this file loads with the export workflow without the record's chunk.
 */
import { sha256Text, type Sha256Hex } from '@/lib/automation/core/digest';
import type { ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';
import { photoDeliveredWitness } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { exportAccount, type SettledExportResult } from './exportAccount';
import type { ExportTee, TeeFile } from './exportTee';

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

export interface ExportRecordPort {
  appendEvent(event: unknown): Promise<{ readonly ok: boolean }>;
  appendEvents?(events: readonly unknown[]): Promise<{ readonly ok: boolean }>;
}
export type ExportContentKeys = (
  project: ProjectKeyV1,
  photos: readonly LibraryDocumentRef[],
  signal?: AbortSignal,
) => Promise<ReadonlyMap<string, Sha256Hex | null>>;

/** Every photo: null, which never matches, so "changed" stays exactly as the delivery ledger says. */
export const NO_EXPORT_CONTENT_KEYS: ExportContentKeys = async (_project, photos) => new Map(photos.map(ref => [ref.id, null]));

const CONTENT_KEY_DOMAIN = 'gimpshop.record.export-content-key.v2';
const HEAD_KEY_DOMAIN = 'gimpshop.record.export-head-key.v1';

/**
 * A photo's key stands for the file an export would write from it: its kept result's output digest bound to the
 * photo's head as it is now (`photoDeliveredWitness`). A hand retouch, a re-keep, a replacement or an export of the
 * original all move the head, so the key differs and the photo stays "changed"; only a photo whose head is the one
 * last written can match. A photo without exactly one kept result (edited by hand, or an original) is keyed by its
 * head alone, which is what the delivery ledger goes by. Null when any row in the read is unreadable: what would be
 * written is then unknown, and an unknown key never matches.
 */
export function exportContentKeysFromRecord(db: () => Promise<Pick<ProjectRecordDb, 'readPhotoLatest'>>): ExportContentKeys {
  return async (project, photos, signal) => {
    const keys = new Map<string, Sha256Hex | null>(photos.map(ref => [ref.id, null]));
    if (signal?.aborted) return keys;
    const read = await (await db()).readPhotoLatest(project);
    if (signal?.aborted || read.unreadable > 0 || read.truncated) return keys;
    const digests = new Map<string, Sha256Hex[]>();
    for (const row of read.rows) {
      if (!row.kept?.outputDigest || !keys.has(row.refId)) continue;
      let list = digests.get(row.refId);
      if (!list) digests.set(row.refId, list = []);
      list.push(row.kept.outputDigest);
    }
    for (const ref of photos) {
      if (signal?.aborted) return keys;
      const found = digests.get(ref.id);
      const head = photoDeliveredWitness(ref);
      keys.set(ref.id, found?.length === 1
        ? await sha256Text(`${found[0]!}\u0000${head}`, { domain: CONTENT_KEY_DOMAIN })
        : await sha256Text(head, { domain: HEAD_KEY_DOMAIN }));
    }
    return keys;
  };
}

export type Destination = 'downloads' | 'folder' | 'zip';
export type Outcome = 'completed' | 'stopped' | 'unconfirmed';

/** Rows appended per record transaction; matches `projectRecordDb`'s batch ceiling without importing its chunk. */
const APPEND_BATCH_SIZE = 250;
/** Rows appended between yields when falling back to single-row appends. */
const ROWS_PER_SLICE = 25;
const yieldToPage = () => new Promise<void>(resolve => { setTimeout(resolve, 0); });

async function appendOneByOne<T extends { readonly event: unknown }>(
  port: ExportRecordPort,
  items: readonly T[],
  succeeded: T[],
): Promise<void> {
  for (let index = 0; index < items.length; index += 1) {
    if (index > 0 && index % ROWS_PER_SLICE === 0) await yieldToPage();
    const item = items[index]!;
    try {
      const appended = await port.appendEvent(item.event);
      if (appended.ok) succeeded.push(item);
    } catch {
      // A refused or failed row does not stop the others; it counts in `unhashed`.
    }
  }
}

export async function appendExportRows<T extends { readonly event: unknown }>(
  port: ExportRecordPort,
  items: readonly T[],
): Promise<T[]> {
  const succeeded: T[] = [];
  if (items.length === 0) return succeeded;
  if (!port.appendEvents) {
    await appendOneByOne(port, items, succeeded);
    return succeeded;
  }
  for (let offset = 0; offset < items.length; offset += APPEND_BATCH_SIZE) {
    if (offset > 0) await yieldToPage();
    const chunk = items.slice(offset, offset + APPEND_BATCH_SIZE);
    let batchOk = false;
    try {
      batchOk = (await port.appendEvents(chunk.map(item => item.event))).ok;
    } catch {
      // A refused or failed batch transaction wrote nothing; retry per row so valid rows land and refusals count in `unhashed`.
    }
    if (batchOk) {
      succeeded.push(...chunk);
      continue;
    }
    await appendOneByOne(port, chunk, succeeded);
  }
  return succeeded;
}

export const listeners = new Set<() => void>();
/** Called after each export's rows are written (or given up on), so a reader can read again. */
export function subscribeExportRecord(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const projectWriteQueues = new Map<string, Promise<void>>();

/**
 * Serializes record appends per project in settlement order so a slower earlier export cannot append after a faster
 * later export and overwrite it as the newest export, content baseline, or written-name owner.
 */
export function enqueueProjectWrite(project: ProjectKeyV1, task: () => Promise<void>): Promise<void> {
  const key = `${project.projectCreatedAt}\u0000${project.projectId}`;
  const previous = projectWriteQueues.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const settled = run.finally(() => {
    if (projectWriteQueues.get(key) === settled) projectWriteQueues.delete(key);
  });
  projectWriteQueues.set(key, settled);
  return settled;
}

/** Photos buffered before a running folder export appends their `exported` rows to the project record. */
export const EXPORT_STREAM_BATCH_SIZE = 5;

export interface ExportRecordStream {
  /** Call as each written file finishes hashing; flushes the first photo immediately and each batch thereafter. */
  readonly push: (file: TeeFile) => void;
  /** Flushes any buffered rows now (e.g. on pagehide); swallows every failure. */
  readonly flush: () => Promise<void>;
  /** Stops future stream flushes once settlement begins; already-queued flushes still finish before `writeExportRecord`. */
  readonly close: () => void;
  /** Photo ids whose `exported` row was already appended to the record by this stream. */
  readonly writtenIds: ReadonlySet<string>;
  /** Every photo id handed to this stream so far (hashed and confirmed written). */
  readonly seenIds: ReadonlySet<string>;
}

/**
 * Streams `exported` rows to the project record while a single-preset folder export is running, a few at a time,
 * so a closed browser or crash still leaves a durable record of which photos landed on disk.
 */
export function createExportRecordStream(input: {
  readonly port: () => Promise<ExportRecordPort>;
  readonly project: ProjectKeyV1;
  readonly receiptId: string;
  readonly contentKeys: Promise<ReadonlyMap<string, Sha256Hex | null>>;
  readonly batchSize?: number;
  readonly onFlushed?: (photoIds: readonly string[]) => void;
}): ExportRecordStream {
  const batchSize = Math.max(1, input.batchSize ?? EXPORT_STREAM_BATCH_SIZE);
  const seenIds = new Set<string>();
  const writtenIds = new Set<string>();
  const buffer: TeeFile[] = [];
  let flushedFirst = false;
  let closed = false;
  const ready = Promise.all([
    input.contentKeys.catch(() => new Map<string, Sha256Hex | null>()),
    input.port(),
  ]).then(
    value => ({ ok: true as const, value }),
    () => ({ ok: false as const }),
  );
  const base = {
    projectId: input.project.projectId,
    projectCreatedAt: input.project.projectCreatedAt,
    actor: 'person',
    jobId: null,
  } as const;

  const flush = (): Promise<void> => {
    if (closed || buffer.length === 0) return Promise.resolve();
    const batch = buffer.splice(0);
    flushedFirst = true;
    return enqueueProjectWrite(input.project, async () => {
      try {
        const prepared = await ready;
        if (!prepared.ok) return;
        const [keys, port] = prepared.value;
        const pending: { readonly photoId: string; readonly event: unknown }[] = [];
        for (const file of batch) {
          if (writtenIds.has(file.photoId)) continue;
          pending.push({
            photoId: file.photoId,
            event: {
              ...base,
              refId: file.photoId,
              type: 'exported',
              receiptId: input.receiptId,
              fileName: await storedExportFileName(file.fileName),
              fileDigest: file.fileDigest,
              fileByteLength: file.fileByteLength,
              contentKey: keys.get(file.photoId) ?? null,
            },
          });
        }
        if (pending.length === 0) return;
        const appended = await appendExportRows(port, pending);
        if (appended.length === 0) return;
        const ids = appended.map(item => item.photoId);
        for (const id of ids) writtenIds.add(id);
        try { input.onFlushed?.(ids); } catch { /* listener failure never breaks the stream */ }
      } catch {
        // Streamed rows are best-effort; final settlement writes anything left behind.
      }
    });
  };

  return {
    push(file) {
      if (closed || seenIds.has(file.photoId)) return;
      seenIds.add(file.photoId);
      buffer.push(file);
      if (!flushedFirst || buffer.length >= batchSize) void flush();
    },
    flush,
    close() {
      closed = true;
      buffer.length = 0;
    },
    writtenIds,
    seenIds,
  };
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
  /** Photo ids already appended for this receipt by `createExportRecordStream`, skipped here so no row is written twice. */
  readonly alreadyWritten?: ReadonlySet<string>;
}): Promise<void> {
  const prepared = Promise.all([
    input.tee.settle(),
    input.contentKeys.catch(() => new Map<string, Sha256Hex | null>()),
    input.port(),
  ]).then(
    value => ({ ok: true as const, value }),
    () => ({ ok: false as const }),
  );
  return enqueueProjectWrite(input.project, async () => {
    try {
      const ready = await prepared;
      if (!ready.ok) return;
      const { project, receiptId } = input;
      const [{ files, handedOff }, keys, port] = ready.value;
      const account = exportAccount(input.projectPhotoIds, input.askedIds, new Set(handedOff), input.result);
      const written = new Set(account.written);
      const base = { projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, actor: 'person', jobId: null } as const;
      const pending: { readonly event: unknown }[] = [];
      let alreadyAppended = 0;
      for (const file of files) {
        if (!written.has(file.photoId)) continue;
        // One row per photo: the account lists a photo once even if a broken writer handed it off twice.
        written.delete(file.photoId);
        if (input.alreadyWritten?.has(file.photoId)) {
          alreadyAppended += 1;
          continue;
        }
        pending.push({
          event: {
            ...base, refId: file.photoId, type: 'exported', receiptId, fileName: await storedExportFileName(file.fileName),
            fileDigest: file.fileDigest, fileByteLength: file.fileByteLength, contentKey: keys.get(file.photoId) ?? null,
          },
        });
      }
      const rows = alreadyAppended + (await appendExportRows(port, pending)).length;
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
  });
}

export interface MultiPresetExportRecordPart {
  readonly tee: ExportTee;
  readonly result: SettledExportResult | null;
  /** The photos this part was asked for, when the parts do not all take the export's photos. */
  readonly askedIds?: readonly string[];
}

