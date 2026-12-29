/**
 * What of a project lies in one export folder, and which photos are out of date there. The record's `exported` rows do
 * not say which folder they went to. The folder's receipts do: a row belongs to a folder when a receipt there holds the
 * same name and the same SHA-256. Where a name has no receipt (a renamed or moved folder, an export from before
 * receipts) the file itself is read and compared, so a folder is known by what lies in it, never by its name.
 */
import { sha256Blob, type Sha256Hex } from '@/lib/automation/core/digest';
import { exportNameKey } from '@/lib/library/batchExportNames';
import { openFolderReceipts, type FolderReceipts, type KnownExportFolder } from '@/lib/library/exportReceipts';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { exportedRow, type ExportedRow } from './exportChanged';

export interface ExportedFile extends ExportedRow {
  readonly at: number;
  readonly fileDigest: string;
  readonly fileByteLength: number;
}

export interface ExportRows {
  /** Every `exported` row of the project. */
  readonly exported: readonly unknown[];
  /** Each photo's content key as it is now. */
  readonly now: ReadonlyMap<string, Sha256Hex | null>;
  /** Whether the photo is still as the delivery ledger last saw it go out, to whichever folder. */
  readonly isAsLastDelivered: (photoId: string) => boolean;
  /** The exports that went out as a ZIP or as downloads, so into no folder. */
  readonly outsideFolders: ReadonlySet<string>;
}

/** One export into the folder: a preset's own subfolder or '' for the folder itself, `nested` with a subfolder pattern. */
export interface FolderRun { readonly folderName: string; readonly nested: boolean }

export interface FolderStand {
  /** When this project last wrote here; null when none of its files is known to lie here. */
  readonly lastAt: number | null;
  /** Photos that lie here and changed since. */
  readonly changed: ReadonlySet<string>;
  /** Photos that lie here, where an old row does not say what was written. */
  readonly unsure: ReadonlySet<string>;
  /** Photos that never went here and are new for it: they came to the project after `lastAt`, or go out for the first time. */
  readonly added: ReadonlySet<string>;
  /**
   * Photos that are not here though they were in the project when it was written: left out on purpose, or an export here
   * stopped before them. Nobody can tell which, so the person is told how many.
   */
  readonly missing: ReadonlySet<string>;
  /** Every photo with a file here. */
  readonly here: ReadonlySet<string>;
}

function exportedFiles(exported: readonly unknown[]): ExportedFile[] {
  return exported.flatMap(value => {
    const row = exportedRow(value) as ExportedFile | null;
    return row && typeof row.fileDigest === 'string' && Number.isFinite(row.at) ? [row] : [];
  });
}

function splitPath(path: string): { readonly folder: string; readonly name: string } {
  const slash = path.lastIndexOf('/');
  return { folder: path.slice(0, Math.max(0, slash)), name: path.slice(slash + 1) };
}

/**
 * The rows whose file lies in `root` now, as it was written. Reads only; a subfolder that is not there holds none. An
 * unchanged photo has the same bytes in every folder, so a row found here may tell of an export elsewhere: `at` is
 * therefore the receipt's own time, or without one the earliest that any of these rows gives.
 */
export async function exportedFilesInFolder(
  root: FileSystemDirectoryHandle, exported: readonly unknown[],
  receiptsOf: (directory: FileSystemDirectoryHandle) => Pick<FolderReceipts, 'list' | 'writtenAt'> = openFolderReceipts,
): Promise<readonly ExportedFile[]> {
  const byFolder = new Map<string, { readonly path: string; readonly files: ExportedFile[] }>();
  for (const file of exportedFiles(exported)) {
    const path = splitPath(file.fileName).folder;
    const bucket = byFolder.get(exportNameKey(path)) ?? { path, files: [] };
    bucket.files.push(file);
    byFolder.set(exportNameKey(path), bucket);
  }
  const found: ExportedFile[] = [];
  for (const { path, files } of byFolder.values()) {
    let directory = root;
    try {
      for (const part of path ? path.split('/') : []) directory = await directory.getDirectoryHandle(part);
    } catch { continue; }
    const onDisk = new Map<string, string>();
    for await (const name of directory.keys()) onDisk.set(exportNameKey(name), name);
    const folder = receiptsOf(directory);
    const [receipts, times] = await Promise.all([folder.list?.().catch(() => null), folder.writtenAt?.().catch(() => null)]);
    const earliest = new Map<string, number>();
    const idOf = (file: ExportedFile) => `${file.refId}\n${exportNameKey(file.fileName)}\n${file.fileDigest}`;
    for (const file of files) earliest.set(idOf(file), Math.min(file.at, earliest.get(idOf(file)) ?? Infinity));
    const sizes = new Map<string, Set<number>>();
    for (const file of files) {
      const key = exportNameKey(splitPath(file.fileName).name);
      sizes.set(key, (sizes.get(key) ?? new Set()).add(file.fileByteLength));
    }
    const read = new Map<string, Promise<string | null>>();
    // A file of a size no row has was never ours, so most strangers are told apart without being read.
    const digestOnDisk = (key: string, name: string) => {
      let digest = read.get(key);
      if (!digest) {
        digest = directory.getFileHandle(name).then(handle => handle.getFile())
          .then(file => sizes.get(key)?.has(file.size) ? sha256Blob(file) : null).catch(() => null);
        read.set(key, digest);
      }
      return digest;
    };
    for (const file of files) {
      const key = exportNameKey(splitPath(file.fileName).name);
      const name = onDisk.get(key);
      if (name === undefined) continue;
      const marks = receipts?.get(key);
      if (marks ? marks.has(file.fileDigest) : await digestOnDisk(key, name) === file.fileDigest) {
        found.push({ ...file, at: (marks && times?.get(key)) ?? earliest.get(idOf(file)) ?? file.at });
      }
    }
  }
  return found;
}

function newestByPhoto(files: readonly ExportedFile[]): Map<string, ExportedFile> {
  const newest = new Map<string, ExportedFile>();
  for (const file of files) {
    const held = newest.get(file.refId);
    if (!held || file.seq > held.seq) newest.set(file.refId, file);
  }
  return newest;
}

function photoCheck({ exported, now, isAsLastDelivered }: ExportRows): (file: ExportedFile) => 'current' | 'changed' | 'unsure' {
  const last = newestByPhoto(exportedFiles(exported));
  return file => {
    if (last.get(file.refId)?.receiptId === file.receiptId && isAsLastDelivered(file.refId)) return 'current';
    const key = now.get(file.refId);
    if (file.contentKey === null || !key) return 'unsure';
    return file.contentKey === key ? 'current' : 'changed';
  };
}

/** `inFolder` is what {@link exportedFilesInFolder} found; `sent` are the photos about to go out. */
export function folderStand(
  inFolder: readonly ExportedFile[], rows: ExportRows, runs: readonly FolderRun[],
  documents: readonly Pick<LibraryDocumentRef, 'id' | 'addedAt'>[], sent: ReadonlySet<string>,
): FolderStand {
  const check = photoCheck(rows);
  const perRun = runs.map(({ folderName, nested }) => {
    const prefix = folderName ? `${exportNameKey(folderName)}/` : '';
    return newestByPhoto(inFolder.filter(({ fileName }) => {
      const key = exportNameKey(fileName);
      return key.startsWith(prefix) && (nested || !key.slice(prefix.length).includes('/'));
    }));
  });
  const all = perRun.flatMap(files => [...files.values()]);
  const here = new Set(all.map(file => file.refId));
  const lastAt = all.length > 0 ? all.reduce((latest, file) => Math.max(latest, file.at), 0) : null;
  const changed = new Set<string>();
  const unsure = new Set<string>();
  for (const id of here) {
    const states = perRun.map(files => { const file = files.get(id); return file ? check(file) : 'changed'; });
    if (states.includes('changed')) changed.add(id);
    else if (states.includes('unsure')) unsure.add(id);
  }
  const wentOut = new Set(exportedFiles(rows.exported).map(file => file.refId));
  const added = new Set(lastAt === null ? [] : documents.filter(({ id, addedAt }) => !here.has(id)
    && (wentOut.has(id) ? addedAt > lastAt : sent.has(id))).map(ref => ref.id));
  const missing = new Set(lastAt === null ? [] : documents.filter(({ id }) => !here.has(id) && !added.has(id)).map(ref => ref.id));
  return { lastAt, changed, unsure, added, missing, here };
}

export interface FolderBehind { readonly name: string; readonly count: number }

/**
 * Of the folders this project is known to have written, the last written one that holds photos changed since. Null when
 * none does. 'unknown' when that cannot be said: no folder is known, an old row does not say what was written, or an
 * export from before every known folder's receipts holds a photo changed since. Goes by receipts alone: no folder is opened.
 */
export function folderBehind(
  folders: readonly KnownExportFolder[], rows: ExportRows,
): FolderBehind | 'unknown' | null {
  const check = photoCheck(rows);
  const files = exportedFiles(rows.exported);
  const lie = (folder: KnownExportFolder, file: ExportedFile) =>
    folder.files.get(exportNameKey(splitPath(file.fileName).name))?.has(file.fileDigest) === true;
  let known = false;
  let unsure = false;
  let behind = null as (FolderBehind & { readonly at: number }) | null;
  for (const folder of folders) {
    const here = [...newestByPhoto(files.filter(file => lie(folder, file))).values()];
    if (here.length === 0) continue;
    known = true;
    const states = here.map(check);
    unsure ||= states.includes('unsure');
    const count = states.filter(state => state === 'changed').length;
    const at = here.reduce((latest, file) => Math.max(latest, file.at), 0);
    if (count > 0 && (!behind || at > behind.at)) behind = { name: folder.name, count, at };
  }
  if (behind) return { name: behind.name, count: behind.count };
  // What was written before the first receipt went to a folder nobody noted. A later file is in a known one, or was replaced there.
  const receiptsFrom = Math.min(...folders.map(folder => folder.since ?? Infinity));
  const isFolderUnknown = files.some(file => file.at < receiptsFrom && !rows.outsideFolders.has(file.receiptId) && check(file) !== 'current');
  return known && !unsure && !isFolderUnknown ? null : 'unknown';
}
