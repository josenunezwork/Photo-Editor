/**
 * Reads the project record for the per-folder questions (docs/adr/2185-changed-is-counted-against-the-folder-that-was-picked.md): how a picked folder stands, and
 * whether a folder written earlier fell behind. Loaded when a folder is picked or the band says "No changes since".
 */
import { exportContentKeysFromRecord } from '@/lib/library/exportRecord/exportRecordWriter';
import {
  exportedFilesInFolder, folderBehind, folderStand, type ExportRows, type FolderBehind, type FolderRun, type FolderStand,
} from '@/lib/library/exportRecord/exportFolderStand';
import { lastWrittenNamesOf, type ExportWrittenNames } from '@/lib/library/exportRecord/exportChanged';
import { listExportFolders } from '@/lib/library/exportReceipts';
import { isAsDelivered, loadProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import { readAllOfType } from './useExportRecord';

type Project = Pick<LibraryProject, 'id' | 'createdAt'>;

async function readRows(project: Project, documents: readonly LibraryDocumentRef[], signal: AbortSignal): Promise<ExportRows | null> {
  const { projectRecord } = await import('@/lib/automation/project/record/projectRecordHandle');
  const db = projectRecord();
  const key = { projectId: project.id, projectCreatedAt: project.createdAt };
  const [exported, finished] = await Promise.all([readAllOfType(db, key, 'exported', signal), readAllOfType(db, key, 'export-finished', signal)]);
  if (!exported) return null;
  const outsideFolders = new Set((finished ?? []).flatMap(row => {
    const { destination, receiptId } = row as { readonly destination?: unknown; readonly receiptId?: unknown };
    return typeof receiptId === 'string' && destination !== 'folder' ? [receiptId] : [];
  }));
  const now = await exportContentKeysFromRecord(async () => db)(key, documents, signal);
  const ledger = await loadProjectDeliveryHeads(key);
  if (ledger === undefined) return null;
  const heads = ledger?.heads ?? {};
  const byId = new Map(documents.map(ref => [ref.id, ref]));
  return { exported, now, outsideFolders, isAsLastDelivered: id => { const ref = byId.get(id); return ref !== undefined && isAsDelivered(ref, heads[id]); } };
}

export interface PickedFolder {
  readonly stand: FolderStand;
  /** The names this project's photos have in this folder; empty for a folder it is not known to have written. */
  readonly names: ExportWrittenNames;
}

/** `documents` are all photos of the project that can be exported, `sent` the ones about to go out. Null when the record cannot be read. */
export async function readPickedFolder(
  project: Project, directory: FileSystemDirectoryHandle, documents: readonly LibraryDocumentRef[],
  sent: readonly LibraryDocumentRef[], runs: readonly FolderRun[],
): Promise<PickedFolder | null> {
  const rows = await readRows(project, documents, new AbortController().signal);
  if (!rows) return null;
  const inFolder = await exportedFilesInFolder(directory, rows.exported);
  return { stand: folderStand(inFolder, rows, runs, documents, new Set(sent.map(ref => ref.id))), names: lastWrittenNamesOf(inFolder) };
}

export async function readFolderBehind(
  project: Project, documents: readonly LibraryDocumentRef[], signal: AbortSignal,
): Promise<FolderBehind | 'unknown' | null> {
  const [rows, folders] = await Promise.all([readRows(project, documents, signal), listExportFolders()]);
  return rows ? folderBehind(folders, rows) : 'unknown';
}
