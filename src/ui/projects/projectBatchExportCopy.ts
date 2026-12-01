import { countNoun, shortenName } from '@/lib/shell/copyFormat';

export const PROJECT_BATCH_EXPORT_COPY = {
  tooltip: 'Export all documents',
  label: (projectName: string) => 'Export all documents in ' + projectName,
  status: 'Project Export',
  requestedPhotos: (count: number) => `${countNoun(count, 'photo')} sent to Downloads`,
  details: 'Export details',
  dismiss: 'Dismiss',
  selected: 'Selected',
  all: 'All Documents',
  photoScopes: {
    all: 'All photos',
    'edited-kept': 'Edited or kept photos',
    selected: 'Selected photos',
    shown: 'Shown photos',
  },
  shownPicks: 'Shown picks',
  lookScope: (lookName: string) => `Photos kept with “${lookName}”`,
  retryScope: 'Remaining photos',
  resume: 'Export Remaining Photos',
  manifestFailed: 'The export list (CSV) could not be saved.',
  manifestStopped: 'The export list (CSV) was skipped when you stopped.',
  photoScopeCount: (scope: string, total: number) => `${scope} · ${countNoun(total, 'photo')}`,
  running: 'Stop Export',
  exporting: 'Exporting…',
  stopping: 'Stopping…',
  stopped: 'Export Stopped',
  completed: 'Export Finished',
  unconfirmed: 'Export Unconfirmed',
  unconfirmedDetail: 'Export stopped without a complete result. Check Downloads before starting another export.',
  scope: (name: string, scope: string, total: number) => `“${name}” · ${scope} · ${countNoun(total, 'document')}`,
  progress: (done: number, total: number, requested: number, title?: string) =>
    `${done.toString()} of ${countNoun(total, 'document')} processed · ${countNoun(requested, 'download request')}${title ? ` · Preparing “${title}”…` : ''}`,
  result: (requested: number, failed: number, unrequested: number) =>
    `${countNoun(requested, 'download')} started · ${countNoun(failed, 'photo')} to check · ${countNoun(unrequested, 'photo')} not exported.`,
  deliveryProgress: (done: number, total: number, title?: string) =>
    `${done} of ${countNoun(total, 'photo')} processed${title ? ` · Preparing “${shortenName(title, 24)}”…` : ''}`,
  deliveryNotice: 'Stop or leave this view to stop exporting. Files already saved to your folder stay there.',
  failure: (title: string, reason: string) => `“${title}”: ${reason}`,
  sourceChanged: 'This photo’s source changed. Review it before exporting again.',
  notice: 'Stop or leave this view to prevent further downloads. Preparation already in progress may finish. Check Downloads for requests already sent; those cannot be undone here.',
  downloadsNotice: 'Check Downloads to confirm the files saved. Downloads already requested cannot be undone here.',
} as const;
