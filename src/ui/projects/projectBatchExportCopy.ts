import type { ProjectExportDeliveryKind } from '@/lib/library/batchExport';
import { countNoun, countText, shortenName } from '@/lib/shell/copyFormat';
import { timeLeftText } from '@/lib/shell/timeFormat';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';
import { isExportFinishing, type ExportFinishing, type ExportPace } from './projectBatchExportPace';

const EXPORT_ESTIMATING = 'Working out the time left…';
const exportPreparing = (title: string) => `Preparing “${shortenName(title, 24)}”…`;
const exportPaceText = ({ secondsLeft }: ExportPace) => timeLeftText(secondsLeft * 1000);

const quotedFolder = (name: string) => `“${shortenName(name, 40)}”`;

export const PROJECT_BATCH_EXPORT_COPY = {
  tooltip: 'Export all photos',
  label: (projectName: string) => 'Export all photos in ' + projectName,
  status: 'Project Export',
  /** The clean-finish line names where the run delivered: one file each into Downloads (no delivery), the chosen folder, or one ZIP in Downloads. */
  requestedPhotos: (count: number, delivery?: ProjectExportDeliveryKind, folderName?: string) => delivery === 'folder'
    ? `${countNoun(count, 'photo')} saved to ${folderName ? quotedFolder(folderName) : 'the chosen folder'}`
    : `${countNoun(count, 'photo')}${delivery === 'zip' ? ' in a ZIP' : ''} ${savesGoStraightToDownloads() ? 'saved' : 'sent'} to Downloads`,
  details: 'Export details',
  departure: {
    title: 'Stop the export and leave?',
    body: 'Leaving this project stops the export. Photos already exported stay where they were sent; the rest are not exported.',
    zipBody: 'Leaving this project stops the export and discards the unfinished ZIP. No ZIP file will be saved.',
    keep: 'Keep Exporting',
    stop: 'Stop and Leave',
  },
  dismiss: 'Done',
  selected: 'Selected',
  all: 'All Photos',
  photoScopes: {
    all: 'All photos',
    'except-rejects': 'All except rejects',
    'edited-kept': 'Finished photos',
    kept: 'Kept photos',
    selected: 'Selected photos',
    shown: 'Shown photos',
    changed: 'Changed or new since last export',
  },
  shownPicks: 'Shown picks',
  /** An export asked for photos that were all left out: why nothing opens. */
  onlyLeftOut: (count: number) => count === 1 ? 'You chose Leave Out for this photo, so it is not exported.'
    : 'You chose Leave Out for these photos, so they are not exported.',
  lookScope: (lookName: string) => `Photos kept with “${lookName}”`,
  retryScope: 'Remaining photos',
  retryKeptScope: 'Remaining kept photos',
  resume: 'Export Remaining Photos',
  manifestFailed: 'The export list (CSV) could not be saved. Your exported photos are unaffected; export again if you need the list.',
  manifestStopped: 'The export list (CSV) was skipped when you stopped.',
  photoScopeCount: (scope: string, total: number) => `${scope} · ${countNoun(total, 'photo')}`,
  running: 'Stop Export',
  exporting: 'Exporting…',
  stopping: 'Stopping…',
  stopped: 'Export Stopped',
  completed: 'Export Finished',
  unconfirmed: 'Export Unconfirmed',
  unconfirmedDetail: 'Export stopped without a complete result. Check Downloads before starting another export.',
  unconfirmedFolderDetail: 'Export stopped without a complete result. Check the chosen folder before starting another export.',
  unconfirmedZipDetail: 'Export stopped without a complete result. The ZIP was not saved; try again.',
  scope: (name: string, scope: string, total: number) => `“${name}” · ${scope} · ${countNoun(total, 'photo')}`,
  progress: (done: number, total: number, requested: number, title?: string) =>
    `${countText(done)} of ${countNoun(total, 'photo')} processed · ${countNoun(requested, 'photo')} sent${title ? ` · Preparing “${title}”…` : ''}`,
  /** Clean finish when some files were skipped by the person's own "Skip it" choice: not a fault. */
  skippedExistingResult: (saved: number, alreadyThere: number) => {
    const already = `${countText(alreadyThere)} ${alreadyThere === 1 ? 'was' : 'were'} already there`;
    return saved > 0 ? `${countText(saved)} saved · ${already}` : already;
  },
  /**
   * Only the clauses that are not zero, and no place: the same line is drawn for Downloads, folder and ZIP exports.
   * Failed and never-reached photos share one word, "not exported"; the noun is said once, on the first clause.
   */
  result: (requested: number, failed: number, unrequested: number) => {
    const notExported = failed + unrequested;
    const clauses = [
      requested > 0 ? `${countNoun(requested, 'photo')} exported` : '',
      notExported > 0 ? `${requested > 0 ? countText(notExported) : countNoun(notExported, 'photo')} not exported` : '',
    ].filter(Boolean);
    return (clauses.length > 0 ? clauses.join(' · ') : 'No photos exported') + '.';
  },
  deliveryProgress: (done: number, total: number, title?: string) =>
    `${countText(done)} of ${countNoun(total, 'photo')} processed${title ? ` · Preparing “${shortenName(title, 24)}”…` : ''}`,
  /** Running line, full and compact: count, then pace or the estimating note; the title only in the full variant. */
  runningLine: (done: number, total: number, pace: ExportPace | ExportFinishing | null | undefined, title?: string) =>
    isExportFinishing(pace) ? `All ${countNoun(total, 'photo')} prepared · ${pace.finishing === 'zip' ? 'saving the ZIP…' : 'finishing the folder…'}`
    : `${countText(done)} of ${countNoun(total, 'photo')} · ${pace && !isExportFinishing(pace) ? exportPaceText(pace) : EXPORT_ESTIMATING}${title ? ` · ${exportPreparing(title)}` : ''}`,
  /** The photo being prepared, drawn as its own muted line under the running count. */
  preparing: exportPreparing,
  stoppingLine: (done: number, total: number) => `${countText(done)} of ${countNoun(total, 'photo')}`,
  estimating: EXPORT_ESTIMATING,
  requestsSent: (requested: number) => `${countNoun(requested, 'photo')} sent so far.`,
  deliveryNotice: (folderName?: string) =>
    `Stop or leave this view to stop exporting. Files already saved to ${folderName ? quotedFolder(folderName) : 'your folder'} stay there.`,
  failure: (title: string, reason: string) => `“${title}”: ${reason}`,
  sourceChanged: 'This photo’s source changed. Review it before exporting again.',
  notice: 'Stop or leave this view to prevent further downloads. Preparation already in progress may finish. Check Downloads for requests already sent; those cannot be undone here.',
  downloadsNotice: 'Check Downloads to confirm the files saved. Downloads already requested cannot be undone here.',
} as const;

export function projectBatchExportUnconfirmedDetail(delivery?: ProjectExportDeliveryKind): string {
  if (delivery === 'folder') return PROJECT_BATCH_EXPORT_COPY.unconfirmedFolderDetail;
  if (delivery === 'zip') return PROJECT_BATCH_EXPORT_COPY.unconfirmedZipDetail;
  return PROJECT_BATCH_EXPORT_COPY.unconfirmedDetail;
}
