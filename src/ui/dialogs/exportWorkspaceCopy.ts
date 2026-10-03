import type { ExportFormat } from '@/lib/export/encode';
import { exportSummary, type ExportBackground } from '@/lib/export/summary';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

export const EXPORT_WORKSPACE_COPY = {
  queueTitle: 'Responsive size queue',
  queueLabel: 'Queued export sizes',
  addSize: 'Add size',
  addSizeHint: 'Queue another export size',
  queueFull: 'The export queue is full',
  keepOne: 'Keep at least one export size',
  removeSize: 'Remove this export size',
  deepLock: '16-bit TIFF locks the size queue',
  deepNative: '16-bit TIFF exports at the native document size',
  deepQueue: '16-bit TIFF exports one native-size file. Your 8-bit queue is retained in the preset settings.',
  linkedDimensions: 'Width and height stay linked to the selected export scope.',
  unavailable: 'Unavailable',
  dimensionsPending: 'Dimensions are unavailable until the selected scope has been captured.',
  dimensionsNoDocument: 'Open or create a document to configure export dimensions',
  retryPreview: 'Retry Preview',
  previewDocumentChanged: 'The document changed before preview capture. Retry the preview.',
  measurementFailed: 'Encoded size could not be measured.',
  duplicateScale: 'Each queued export must use a different scale.',
  duplicateName: 'Each queued export must resolve to a unique file name.',
  invalidPreset: 'Fix the retained size queue before saving this preset.',
  presetTitle: 'Saved preset',
  presetEmpty: 'Save a named export preset to reuse scope, format, quality, backdrop, and size queue settings',
  presetName: 'Export preset name',
  presetPlaceholder: 'Name this setup',
  save: 'Save',
  replace: 'Replace Preset',
  cancel: 'Cancel',
  replacementStale: 'Preset settings changed. Save again to review the replacement.',
  nameRequired: 'Enter a preset name before saving.',
  capacity: 'All ' + countNoun(12, 'preset slot') + ' are in use. Delete a saved preset or use an existing name to review a replacement.',
  presetExclusions: 'Presets store scope, format, matte, quality, preview backdrop, scales, and suffixes. File names, metadata, and bit depth are not stored. Applying a preset uses 8-bit output.',
  retainedQueue: 'Retained 8-bit queue saved with this preset',
  retainedRepair: 'Switch to 8-bit to repair this queue. The native 16-bit export remains available.',
  exportPending: 'Wait for the current export to finish',
  queueEmpty: 'Queue at least one export file',
  settingsTitle: 'Next export settings',
  settingsHint: 'Changes here apply to your next export. The current export keeps the settings you chose when it started.',
  manifestTitle: 'Export details',
  manifestHint: 'These are the source, settings, and file names you chose when you started. Each file captures this source; a source change prevents the next file from starting.',
  downloadRequested: 'Download requested',
  encoding: 'Encoding…',
  stopping: 'Finishing current file after Stop…',
  unconfirmed: 'Download request unconfirmed',
  notAttempted: 'Not attempted',
  notRequested: 'Not requested',
  waiting: 'Waiting',
  uncertainHint: 'Check browser downloads before choosing a retry. This file may already have been requested; retrying can download a duplicate.',
  retryFile: 'Retry This File',
  omitFile: 'Continue Without This File',
  retryChosen: 'Selected for retry',
  omitChosen: 'Omitted by you · delivery remains unconfirmed',
  earlierUnconfirmed: 'An earlier download request remains unconfirmed.',
  latestAttempt: 'Latest attempt',
  chooseRecovery: 'Choose whether to retry or omit each file with an unconfirmed request.',
  decisionHint: 'These choices prepare the remaining list. Use Export Remaining to request those files.',
  nothingRemaining: 'No files remain selected. You can close these details or use Restart All.',
  remainingHint: 'Export Remaining uses the reviewed source and settings. Requested and omitted files are excluded.',
  changedHint: 'Export settings changed. Restart All uses the current settings and reviewed source.',
  restart: 'Restart All',
  remaining: 'Export Remaining',
  restartHint: 'Restart All requests the whole current queue again. Previously requested files listed above, including unconfirmed requests, may download again.',
  publicationHint: 'A download was requested, but editor notifications could not finish. Review Export details.',
  retainedHint: 'Review the per-file outcomes in Export details before closing.',
  noMetadata: 'No metadata included',
  planned: 'Planned dimensions',
  scale: 'Scale %',
  width: 'Width',
  height: 'Height',
} as const;

export const exportQueueEditLabel = (index: number, width: number | null, height: number | null) =>
  'Edit export size ' + (index + 1).toString() + ', ' + (width && height ? dimensionText(width, height) : EXPORT_WORKSPACE_COPY.unavailable);
export const exportQueueSuffixLabel = (index: number) => 'File suffix for export size ' + (index + 1).toString();
export const exportQueueRemoveLabel = (index: number, reason: string | null) =>
  'Remove export size ' + (index + 1).toString() + (reason ? '. ' + reason : '');
export const exportPresetReplacePrompt = (name: string) => 'Replace “' + name + '” with these settings?';
export const exportPresetSaved = (name: string, persisted: boolean) => persisted
  ? 'Saved “' + name + '” locally.'
  : 'Kept “' + name + '” for this session. Saving to browser storage was not confirmed.';
export const exportPresetDeleteLabel = (name: string | null, session = false) => name
  ? 'Delete ' + (session ? 'session-only setup ' : 'stored preset ') + '“' + name + '”'
  : 'Delete saved export preset. Choose a saved preset to delete';
export const exportManifestCount = (count: number) => countNoun(count, 'file');
export const exportSettingSummary = (scope: string, format: ExportFormat, background: ExportBackground, quality: number, bitDepth?: number) => {
  const summary = exportSummary({ background, format, quality, scale: 1, sourceWidth: null, sourceHeight: null });
  return (scope === 'active-layer' ? 'Layer' : scope === 'selection' ? 'Selection' : 'Document')
    + ' · ' + summary.encodingText + (bitDepth ? ' · ' + bitDepth.toString() + '-bit' : '')
    + ' · Matte: ' + background;
};
export const exportBackdropSummary = (backdrop: string) => 'Preview backdrop: ' + backdrop;
export const exportSuffixSummary = (scale: string, suffix: string) => scale + ' · ' + (suffix ? 'Suffix: “' + suffix + '”' : 'Automatic suffix');

export const exportUnavailableDimensionLabel = (label: string, reason: string) => label + '. ' + reason;

export const exportActionLabel = (label: string, reason: string | null) => reason ? label + ' — ' + reason : label;

export const exportRecoveryChoiceLabel = (label: string, fileName: string) => label + ' · “' + fileName + '”';
export const exportRecoveryAnnouncement = (fileName: string, decision: 'retry' | 'omit') => decision === 'retry'
  ? '“' + fileName + '” is selected for retry. Use Export Remaining to request it; a duplicate may download.'
  : '“' + fileName + '” is omitted. Its delivery remains unconfirmed. Other selected files wait for Export Remaining.';
