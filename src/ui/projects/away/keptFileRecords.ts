import { localStorageOrNull } from '@/lib/library/localRecordList';
import { recordWatchedFolderDelivery } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { keyFor, VERSION, listeners, type KeptFilesProject, type KeptFileWritten, ID, isOutput, readKeptFiles } from '@/ui/projects/away/keptFiles';

export const KEPT_FILES_LIMIT = 5000;

function writeKeptFiles(projectId: string, files: Map<string, string>): void {
  const entries = [...files].slice(Math.max(0, files.size - KEPT_FILES_LIMIT));
  try {
    localStorageOrNull()?.setItem(keyFor(projectId), JSON.stringify({ version: VERSION, files: entries }));
  } catch {
    // A full or refusing storage loses the note only; the file is in the folder all the same.
  }
  for (const listener of listeners) listener();
}

/**
 * Remembers a batch of files a watched folder wrote for one project and puts their written heads on the
 * delivery record in one write per store. Pass the project as it is now, so each head is the one just kept.
 */
export function recordKeptFiles(project: KeptFilesProject, written: readonly KeptFileWritten[]): void {
  const valid = written.filter(item => ID.test(item.documentId) && isOutput(item.output));
  if (valid.length === 0) return;
  const files = readKeptFiles(project.id);
  for (const item of valid) {
    // Re-inserting moves the photo to the newest position, so the cap drops the oldest.
    files.delete(item.documentId);
    files.set(item.documentId, item.output);
  }
  writeKeptFiles(project.id, files);
  const byId = new Map(project.documents.map(document => [document.id, document]));
  const refs: LibraryDocumentRef[] = [];
  for (const item of valid) {
    const ref = byId.get(item.documentId);
    if (ref) refs.push(ref);
  }
  if (refs.length > 0) void recordWatchedFolderDelivery({ projectId: project.id, projectCreatedAt: project.createdAt, refs, at: Date.now() });
}

/**
 * The watched folder's written-file listener for one project: remembers the file and puts the photo's
 * written head on the delivery record. Pass the project as it is now, so the head is the one just kept.
 */
export function keptFilePort(project: KeptFilesProject): (written: KeptFileWritten) => void {
  return written => recordKeptFiles(project, [written]);
}
