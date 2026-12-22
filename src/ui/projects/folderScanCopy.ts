import { MAX_LIBRARY_PROJECT_DOCUMENTS } from '@/lib/library/libraryDb';
import { DIRECTORY_SCAN_MAX_FILES } from '@/lib/platform/fsAccess';
import { countNoun, countText } from '@/lib/shell/copyFormat';

/**
 * What a folder scan was asked to do, which decides what the notice says
 * happened to the files past the cap.
 */
export type FolderScanKind = 'ingest' | 'tabs';

export const PROJECT_FOLDER_SCAN_MAX_FILES = MAX_LIBRARY_PROJECT_DOCUMENTS;

export const DROP_SOURCE_READ_FAILED = 'The dropped files could not be read. Your files are unchanged. Drop them again.';
export const PROJECT_INGEST_PREPARING = 'Preparing import…';
export const PROJECT_INGEST_STOPPING = 'Stopping import…';
export const PROJECT_INGEST_STOPPED_BEFORE_ADDING = 'Stopped before adding files.';
export const PROJECT_INGEST_BUSY = 'Finish the current import before adding more files.';
export const PROJECT_INGEST_PREPARING_STOP_TOOLTIP = 'Stop before files are added';
export const PROJECT_INGEST_STOP_TOOLTIP = 'Stop after any file already being added finishes';

/** Leaving the project's page ends its import; what landed stays, and this says how much. */
export function projectIngestStoppedOnLeave(projectName: string | undefined, added: number): string {
  const target = projectName ? ` into “${projectName}”` : '';
  return added > 0
    ? `Import${target} stopped when you left the project: ${countNoun(added, 'photo')} added.`
    : `Import${target} stopped when you left the project, before any photos were added.`;
}

export function projectIngestAdding(done: number, total: number): string {
  return `Adding ${countText(done)} of ${countText(total)}…`;
}

export function projectIngestScanning(found: number): string {
  return `Scanning folder… ${countNoun(found, 'photo')} found`;
}

/**
 * Whether a directory scan stopped at its cap rather than reaching the end of
 * the folder.
 *
 * The scan does not look past the file cap, so any remaining files are never
 * enumerated, so they are not even counted as "skipped" in the ingest summary.
 * Hitting the cap exactly is the one case a length test cannot distinguish, so
 * the notice states the reached limit without claiming that more files exist.
 */
export function folderScanWasTruncated(
  collected: number,
  cap: number = DIRECTORY_SCAN_MAX_FILES,
): boolean {
  return collected >= cap;
}

/**
 * The info toast shown after a folder scan that stopped at its cap. A standalone
 * toast is a complete sentence, so it takes a terminal period.
 */
export function folderScanLimitNotice(
  kind: FolderScanKind,
  cap: number = DIRECTORY_SCAN_MAX_FILES,
): string {
  // Projects hold photos; a folder opened as tabs is editor documents, so that sentence keeps "image".
  return kind === 'ingest'
    ? `The folder scan reached the limit of ${countNoun(cap, 'photo')}.`
    : `Read the first ${countNoun(cap, 'image')} in that folder.`;
}

export function folderScanDepthNotice(skipped: number, maxDepth: number): string {
  return `Skipped ${countNoun(skipped, 'subfolder')} past the ${maxDepth.toString()}-level scan limit.`;
}

export function folderScanUnreadableSubfoldersNotice(skipped: number): string {
  return `Skipped ${countNoun(skipped, 'unreadable subfolder')}.`;
}

/** The "Add folder…" tooltip, which states the bound the walk enforces. */
export function addFolderTooltip(cap: number = PROJECT_FOLDER_SCAN_MAX_FILES): string {
  return `Add up to ${countNoun(cap, 'photo')} from a folder`;
}

/** The hub's "Import folder" tooltip, which states the same bound. */
export function importFolderTooltip(cap: number = DIRECTORY_SCAN_MAX_FILES): string {
  return `Open up to ${countNoun(cap, 'supported image')} from a folder as tabs`;
}
