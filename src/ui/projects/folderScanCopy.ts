import { DIRECTORY_SCAN_MAX_FILES } from '@/lib/platform/fsAccess';
import { countNoun } from '@/lib/shell/copyFormat';

/**
 * What a folder scan was asked to do, which decides what the notice says
 * happened to the files past the cap.
 */
export type FolderScanKind = 'ingest' | 'tabs';

export const DROP_SOURCE_READ_FAILED = 'Could not read the dropped files or folder. Try dropping them again.';

/**
 * Whether a directory scan stopped at its cap rather than reaching the end of
 * the folder.
 *
 * `listOpenableFilesInDirectory` returns a plain array, so a caller cannot tell
 * a complete scan from a truncated one; the files past the cap are never
 * enumerated, so they are not even counted as "skipped" in the ingest summary.
 * Hitting the cap exactly is the one case a length test cannot distinguish, and
 * the notice is worded ("the first N") so it stays true there too.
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
  const count = countNoun(cap, 'image');
  return kind === 'ingest'
    ? `Added the first ${count} from that folder. Add the rest in another pass.`
    : `Opened the first ${count} from that folder.`;
}

/** The "Add folder…" tooltip, which states the bound the walk enforces. */
export function addFolderTooltip(cap: number = DIRECTORY_SCAN_MAX_FILES): string {
  return `Add up to ${countNoun(cap, 'image')} from a folder`;
}

/** The hub's "Import folder" tooltip, which states the same bound. */
export function importFolderTooltip(cap: number = DIRECTORY_SCAN_MAX_FILES): string {
  return `Open up to ${countNoun(cap, 'supported image')} from a folder as tabs`;
}
