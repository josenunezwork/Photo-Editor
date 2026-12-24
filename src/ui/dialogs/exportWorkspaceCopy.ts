import type { ExportFormat } from '@/lib/export/exportFormats';
import { exportSummary, type ExportBackground } from '@/lib/export/summary';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import type { ExportWorkspacePreset } from '@/lib/export/exportSizePresets';
import { exportLimitText } from '@/lib/export/exportByteText';
import { exportPresetDelivery } from '@/lib/export/exportDeliveryPreset';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

export const EXPORT_WORKSPACE_COPY = {
  batchOptions: 'Batch and File Limits',
  sourceOptions: 'Source and Color',
  presetOptions: 'Saved Presets',
  colorBoundary: 'Every format exports RGB tagged or treated as sRGB, with no CMYK separation or output-profile conversion.',
  queueTitle: 'Sizes',
  queueLabel: 'Queued export sizes',
  includeAll: 'Include All',
  includeAllHint: 'Include every prepared size in the next export',
  inclusionHint: 'Checked sizes export; the selected size drives the preview.',
  noneSelected: 'Select at least one queued size before exporting.',
  addSize: 'Add Size',
  addSizeHint: 'Queue another export size',
  queueFull: 'The export queue is full',
  keepOne: 'Keep at least one export size',
  removeSize: 'Remove this export size',
  deepLock: '16-bit TIFF locks the size queue',
  deepNative: '16-bit TIFF exports at the full document size',
  deepQueue: '16-bit TIFF exports one full-size file and keeps your 8-bit sizes for presets.',
  linkedDimensions: 'Width and height stay in proportion.',
  unavailable: 'Unavailable',
  dimensionsPending: 'The size shows here once the preview is ready.',
  dimensionsNoDocument: 'Open or create a document to configure export dimensions',
  retryPreview: 'Try Again',
  measurementFailed: 'The export size could not be measured, so the preview shows the original. Choose Try Again or another format.',
  previewFailed: 'The export preview could not open. Your photo is unchanged. Choose Try Again to refresh the preview.',
  duplicateScale: 'Two sizes use the same scale. Give each a different one.',
  duplicateName: 'Two files would have the same name. Give each size a different suffix.',
  invalidPreset: 'Fix the size list before saving this preset.',
  invalidDeliveryPreset: 'Choose at least one size and at most ' + countNoun(8, 'selected file') + ', with supported formats and a valid byte limit, before saving this preset.',
  unavailableDeliveryPreset: 'This preset is damaged or uses a format that isn’t available here. Your current settings were kept.',
  presetTitle: 'Saved preset',
  presetEmpty: 'Name and save these settings below to reuse them',
  presetName: 'Export preset name',
  presetPlaceholder: 'Name this setup',
  save: 'Save',
  replace: 'Replace Preset',
  cancel: 'Cancel',
  replacementStale: 'Preset settings changed. Save again to review the replacement.',
  nameRequired: 'Enter a preset name before saving.',
  capacity: 'All ' + countNoun(12, 'preset slot') + ' are in use. Delete a saved preset or use an existing name to review a replacement.',
  presetExclusions: 'Presets keep formats, sizes, background, quality and file-size limit, not file names or author details.',
  savedDelivery: 'What this preset exports',
  replacementDelivery: 'Replacement delivery settings',
  deliveryIncluded: 'Included',
  deliveryExcluded: 'Not included',
  retainedQueue: '8-bit sizes saved with this preset',
  retainedRepair: 'Switch to 8-bit to fix these sizes. The full-size 16-bit export still works.',
  exportPending: 'Wait for the current export to finish',
  queueEmpty: 'Queue at least one export file',
  settingsTitle: 'Next export settings',
  settingsHint: 'Changes here apply to your next export, not the one running.',
  manifestTitle: 'Export details',
  manifestHint: 'Each file with its photo, settings and what happened.',
  manifestDetails: 'New settings change only the files not yet exported; requested and skipped files keep their earlier settings. Sizes you did not pick are left out, and a source change stops the next file from starting.',
  downloadRequested: 'Sent to Downloads',
  encoding: 'Encoding…',
  stopping: 'Finishing current file after Stop…',
  unconfirmed: 'Download request unconfirmed',
  notRequested: 'Not requested',
  waiting: 'Waiting',
  /** Read per use: the desktop app saves straight to Downloads, a browser owns its downloads. */
  get uncertainHint(): string {
    return savesGoStraightToDownloads()
      ? 'Check Downloads before choosing a retry. This file may already have been saved; retrying can save a duplicate.'
      : 'Check your browser’s downloads before choosing a retry. This file may already have been requested; retrying can download a duplicate.';
  },
  retryFile: 'Retry This File',
  omitFile: 'Continue Without This File',
  retryChosen: 'Selected for retry',
  omitChosen: 'Skipped by you · delivery still unconfirmed',
  earlierUnconfirmed: 'An earlier download request remains unconfirmed.',
  latestAttempt: 'Latest attempt',
  chooseRecovery: 'Choose whether to retry or skip each file with an unconfirmed request.',
  decisionHint: 'These choices prepare the remaining list. Use the export action below to request those files. New settings mean skipping every file with an unconfirmed request.',
  nothingRemaining: 'No files are left from the files you picked. You can close these details or use Restart Selected.',
  remainingHint: 'Export Remaining sends only the files not sent yet.',
  changedHint: 'Settings changed. Restart Selected sends the files you picked with the new settings.',
  restart: 'Restart Selected',
  remaining: 'Export Remaining',
  restartHint: 'Restart Selected requests only the currently selected files again. Previously requested files listed above, including unconfirmed requests, may download again.',
  publicationHint: 'A download was requested, but something went wrong afterward. Check Export details.',
  retainedHint: 'Review the per-file outcomes in Export details before closing.',
  noMetadata: 'No author or copyright',
  planned: 'Size',
  scale: 'Scale %',
  width: 'Width',
  height: 'Height',
} as const;

export const exportQueueEditLabel = (index: number, width: number | null, height: number | null) =>
  'Edit export size ' + (index + 1).toString() + ', ' + (width && height ? dimensionText(width, height) : EXPORT_WORKSPACE_COPY.unavailable);
export const exportQueueIncludeLabel = (index: number, width: number | null, height: number | null) =>
  'Include export size ' + (index + 1).toString() + ', ' + (width && height ? dimensionText(width, height) : EXPORT_WORKSPACE_COPY.unavailable);
export const exportSelectedCount = (selected: number, queued: number) =>
  selected === queued ? countNoun(queued, 'file') : selected.toString() + ' of ' + countNoun(queued, 'file');
export const exportSelectedActionLabel = (selected: number) => 'Export ' + countNoun(selected, 'File');
export const exportSelectedFileSummary = (selected: number, queued: number, fileName: string | null) =>
  exportSelectedCount(selected, queued) + (selected === 1 && fileName ? ' · ' + fileName : '');
// The simple form with one file says only its name ; any other count, or the full form, keeps the counts.
const exportSimpleSingle = (simple: boolean, selected: number, queued: number) => simple && selected === 1 && queued === 1;
/** One file says what it will be and, once measured, how large; several say how many. */
export const exportPrimaryActionLabel = (selected: number, format: ExportFormat, size: string | null, smallerSize: string | null) =>
  selected === 1 ? ['Export ' + EXPORT_IMAGE_COPY.formatNames[format], smallerSize, size].filter(Boolean).join(', ') : exportSelectedActionLabel(selected);
/** After the file count, when every file is smaller than the photo. */
export const exportLargestSize = (size: string) => `up to ${size}, smaller than the photo`;
/** The size of the largest file, when even that one is smaller than the photo; null when one keeps its size. */
export function exportSmallerSize(files: readonly { width: number; height: number }[], width: number | null, height: number | null): string | null {
  if (files.length === 0 || width === null || height === null) return null;
  const largest = files.reduce((a, b) => (Math.max(b.width, b.height) > Math.max(a.width, a.height) ? b : a));
  return Math.max(largest.width, largest.height) < Math.max(width, height) ? dimensionText(largest.width, largest.height, '') : null;
}
/** Names the place before the press; the web says where the files are headed, never that they were saved. */
export const exportFooterSummary = (simple: boolean, selected: number, queued: number, fileName: string | null) =>
  (savesGoStraightToDownloads() ? 'Saves to Downloads' : 'Goes to your browser’s downloads') + ' · '
    + (exportSimpleSingle(simple, selected, queued) && fileName ? fileName : exportSelectedFileSummary(selected, queued, fileName));
export const exportQueueSuffixLabel = (index: number) => 'File suffix for export size ' + (index + 1).toString();
export const exportQueueRemoveLabel = (index: number, reason: string | null) =>
  'Remove export size ' + (index + 1).toString() + (reason ? '. ' + reason : '');
export const exportPresetSaved = (name: string, persisted: boolean) => persisted
  ? 'Saved “' + name + '” locally.'
  : 'Kept “' + name + '” for this session. Saving to browser storage was not confirmed.';
export const exportPresetDeleteLabel = (name: string | null, session = false) => name
  ? 'Delete ' + (session ? 'session-only setup ' : 'stored preset ') + '“' + name + '”'
  : 'Delete saved export preset. Choose a saved preset to delete';
export const exportSettingSummary = (scope: string, format: ExportFormat, background: ExportBackground, quality: number, bitDepth?: number) => {
  const summary = exportSummary({ background, format, quality, scale: 1, sourceWidth: null, sourceHeight: null });
  return (scope === 'active-layer' ? 'Layer' : scope === 'selection' ? 'Selection' : 'Whole image')
    + ' · ' + summary.encodingText + (bitDepth ? ' · ' + bitDepth.toString() + '-bit' : '')
    + ' · Background: ' + background;
};
export const exportPresetDeliveryFormatSummary = (preset: ExportWorkspacePreset) => {
  const delivery = exportPresetDelivery(preset);
  const formats = [preset.format, ...delivery.companions].map((format) => format === 'webp' ? 'WebP' : format.toUpperCase());
  return formats.join(' + ') + ' · ' + delivery.authoredBackground + ' background';
};
export const exportPresetDeliveryCountSummary = (preset: ExportWorkspacePreset) => {
  const delivery = exportPresetDelivery(preset);
  const included = delivery.included.filter(Boolean).length;
  return included.toString() + ' of ' + countNoun(preset.sizes.length, 'size')
    + ' · ' + countNoun(included * (delivery.companions.length + 1), 'file');
};
export const exportPresetDeliveryLimitSummary = (preset: ExportWorkspacePreset) => {
  const maxBytes = exportPresetDelivery(preset).maxBytes;
  return maxBytes === null ? 'No file-size limit' : 'Files up to ' + exportLimitText(maxBytes);
};
export const exportSuffixSummary = (scale: string, suffix: string) => scale + ' · ' + (suffix ? 'Suffix: “' + suffix + '”' : 'automatic file name ending');

export const exportUnavailableDimensionLabel = (label: string, reason: string) => label + '. ' + reason;

/** Follows the note that names the new size. */
export const exportSizesMerged = (count: number) => countNoun(count, 'size') + ' came out the same, so they are now one.';

/** Why a ready-made scale is not offered: this photo would be too large to save. */
export const exportScaleOverLimit = (percent: string) => 'This photo can be exported at up to ' + percent + '.';

export const exportActionLabel = (label: string, reason: string | null) => reason ? label + ' — ' + reason : label;

export const exportRecoveryChoiceLabel = (label: string, fileName: string) => label + ' · “' + fileName + '”';
export const exportRecoveryAnnouncement = (fileName: string, decision: 'retry' | 'omit') => decision === 'retry'
  ? '“' + fileName + '” is selected for retry with unchanged settings. Use Export Remaining to request it; a duplicate may download.'
  : '“' + fileName + '” is skipped. Its delivery is still unconfirmed. Other selected files wait for the export action below.';
