import type { ProjectArchiveManifest } from '@/lib/project/projectArchive';
import type { ProjectBackupExtras } from './projectBackupDetails';
import { backupContentsLines, PROJECT_BACKUP_COPY } from './projectBackupCopy';
import { PROJECT_ARCHIVE_EXTENSION, sanitizeFileName } from '@/lib/project/projectFileKinds';

export type ProjectArchiveRequestStatus = 'ready' | 'requested' | 'uncertain';
export type ProjectArchiveReceiptRow =
  | { kind: 'included'; id: string; title: string; sourceKind: 'snapshot' | 'handle'; width: number; height: number; depthUnreadable?: true }
  | { kind: 'excluded'; title: string; reason: string };

/** Detached native-report projection; no source graph or prepared archive belongs in a receipt. */
export interface ProjectArchiveReceipt {
  projectName: string | null;
  filename: string;
  byteCount: number;
  includedCount: number;
  excludedCount: number;
  snapshotCount: number;
  originalFileCount: number;
  detailsAvailable: boolean;
  rows: readonly ProjectArchiveReceiptRow[];
  /** What the file holds besides the photos, and the looks it could not hold, as sentences. */
  contents: readonly string[];
  leftOut: readonly string[];
  requestStatus: ProjectArchiveRequestStatus;
}

const MAX_RECEIPT_ROWS = 512;
const MAX_DEPTH_UNREADABLE_LINES = 50;
const MAX_RECEIPT_TEXT_UNITS = 65_536;
const MAX_FILENAME_UNITS = 4_096;
// Reserve the closed status/kind/source vocabulary even when request status changes.
const RECEIPT_VOCABULARY_UNITS = 128;

/** Uses the returned manifest name; an oversized suggested filename gets a bounded exact replacement. */
export function projectArchiveReceiptFilename(manifest: ProjectArchiveManifest): string {
  const filename = sanitizeFileName(manifest.project.name) + PROJECT_ARCHIVE_EXTENSION;
  return filename.length <= MAX_FILENAME_UNITS ? filename : 'project' + PROJECT_ARCHIVE_EXTENSION;
}

/** Keeps every captured row or none; visible rows never supply the native totals. */
export function captureProjectArchiveReceipt(manifest: ProjectArchiveManifest, byteCount: number,
  extras: Pick<ProjectBackupExtras, 'looksLeftOut' | 'looksUnread'> & { readonly lightingLeftOut?: readonly string[]; readonly unreadableLooks?: number; readonly fieldsLeftOut?: boolean } = { looksLeftOut: [], looksUnread: false }): ProjectArchiveReceipt {
  const filename = projectArchiveReceiptFilename(manifest);
  let textUnits = RECEIPT_VOCABULARY_UNITS + filename.length + manifest.project.name.length;
  let snapshotCount = 0;
  let originalFileCount = 0;
  for (const entry of manifest.documents) {
    textUnits += entry.id.length + entry.title.length + 'included'.length + entry.sourceKind.length;
    if (entry.sourceKind === 'snapshot') snapshotCount += 1;
    else originalFileCount += 1;
  }
  for (const entry of manifest.excluded) textUnits += entry.title.length + entry.reason.length + 'excluded'.length;
  const detailsAvailable = manifest.documents.length + manifest.excluded.length <= MAX_RECEIPT_ROWS
    && textUnits <= MAX_RECEIPT_TEXT_UNITS;
  const rows: ProjectArchiveReceiptRow[] = detailsAvailable ? [
    ...manifest.documents.map(entry => ({ kind: 'included' as const, id: entry.id, title: entry.title,
      sourceKind: entry.sourceKind, width: entry.width, height: entry.height,
      ...(entry.depthUnreadable ? { depthUnreadable: true as const } : {}) })),
    ...manifest.excluded.map(entry => ({ kind: 'excluded' as const, title: entry.title, reason: entry.reason })),
  ] : [];
  const depthUnreadableDocs = manifest.documents.filter(entry => entry.depthUnreadable);
  const depthUnreadableLines = [
    ...depthUnreadableDocs.slice(0, MAX_DEPTH_UNREADABLE_LINES).map(entry => PROJECT_BACKUP_COPY.photoDepthUnreadable(entry.title)),
    ...(depthUnreadableDocs.length > MAX_DEPTH_UNREADABLE_LINES
      ? [PROJECT_BACKUP_COPY.photoDepthUnreadableMore(depthUnreadableDocs.length - MAX_DEPTH_UNREADABLE_LINES)]
      : []),
  ];
  return {
    projectName: manifest.project.name.length + filename.length + RECEIPT_VOCABULARY_UNITS <= MAX_RECEIPT_TEXT_UNITS
      ? manifest.project.name : null,
    filename, byteCount, includedCount: manifest.documents.length, excludedCount: manifest.excluded.length,
    snapshotCount, originalFileCount, detailsAvailable, rows, requestStatus: 'ready',
    contents: backupContentsLines(manifest),
    leftOut: [...depthUnreadableLines, ...extras.looksLeftOut.map(PROJECT_BACKUP_COPY.lookLeftOut), ...(extras.lightingLeftOut ?? []).map(PROJECT_BACKUP_COPY.lookLightingLeftOut),
      ...(extras.looksUnread ? [PROJECT_BACKUP_COPY.looksUnread] : []),
      ...(extras.unreadableLooks ? [PROJECT_BACKUP_COPY.unreadableLooks(extras.unreadableLooks)] : []),
      ...(extras.fieldsLeftOut ? [PROJECT_BACKUP_COPY.fieldsLeftOut] : [])],
  };
}
