import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_BATCH_EXPORT_COPY = {
  tooltip: 'Export all documents',
  label: (projectName: string) => 'Export all documents in ' + projectName,
  status: 'Project Export',
  requestedPhotos: (count: number) => `${countNoun(count, 'photo')} sent to Downloads`,
  details: 'Export details',
  selected: 'Selected',
  all: 'All Documents',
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
    `${countNoun(requested, 'download request')} · ${countNoun(failed, 'unconfirmed target')} · ${countNoun(unrequested, 'target')} stopped before a download request.`,
  failure: (title: string, reason: string) => `“${title}”: ${reason}`,
  sourceChanged: 'This document’s source is no longer the captured source. Review it before exporting again.',
  notice: 'Stop or leave this view to prevent further downloads. Preparation already in progress may finish. Check Downloads for requests already sent; those cannot be undone here.',
  downloadsNotice: 'Check Downloads to confirm the files saved. Downloads already requested cannot be undone here.',
} as const;
