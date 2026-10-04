import type { ExportFormat } from '@/lib/export/encode';
import { exportSummary, type ExportBackground } from '@/lib/export/summary';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { ExportWorkspacePreset } from '@/lib/export/workspace';
import { exportPresetDelivery } from '@/lib/export/exportDeliveryPreset';

export const EXPORT_WORKSPACE_COPY = {
  queueTitle: 'Responsive size queue',
  queueLabel: 'Queued export sizes',
  includeAll: 'Include All',
  includeAllHint: 'Include every prepared size in the next export',
  inclusionHint: 'Choose which prepared sizes to export. Editing a size changes the preview.',
  noneSelected: 'Select at least one queued size before exporting.',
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
  invalidDeliveryPreset: 'Choose at least one retained size and at most ' + countNoun(8, 'selected file') + ', with supported formats and a valid byte limit, before saving this preset.',
  unavailableDeliveryPreset: 'This preset’s complete delivery settings are invalid or its format is unavailable. The current settings were kept.',
  presetTitle: 'Saved preset',
  presetEmpty: 'Save a named export preset to reuse scope, delivery formats, matte, quality, backdrop, selected sizes, and byte limit',
  presetName: 'Export preset name',
  presetPlaceholder: 'Name this setup',
  save: 'Save',
  replace: 'Replace Preset',
  cancel: 'Cancel',
  replacementStale: 'Preset settings changed. Save again to review the replacement.',
  nameRequired: 'Enter a preset name before saving.',
  capacity: 'All ' + countNoun(12, 'preset slot') + ' are in use. Delete a saved preset or use an existing name to review a replacement.',
  presetExclusions: 'Presets store scope, primary and companion formats, authored matte, quality, preview backdrop, every retained scale and suffix, size inclusion, and the per-file byte limit. File names, metadata, bit depth, and absolute-width intent are not stored. Applying uses 8-bit output. Older presets use only the primary format, include every size, and have no byte limit.',
  savedDelivery: 'Saved delivery settings',
  replacementDelivery: 'Replacement delivery settings',
  deliveryIncluded: 'Included',
  deliveryExcluded: 'Not included',
  retainedQueue: 'Retained 8-bit queue saved with this preset',
  retainedRepair: 'Switch to 8-bit to repair this queue. The native 16-bit export remains available.',
  exportPending: 'Wait for the current export to finish',
  queueEmpty: 'Queue at least one export file',
  settingsTitle: 'Next export settings',
  settingsHint: 'Changes here apply to your next export. The current export keeps the settings you chose when it started.',
  manifestTitle: 'Export details',
  manifestHint: 'These are the selected files, reviewed source, and each file’s retained settings and outcomes. Revised continuation changes only unfinished files; requested and omitted files keep their earlier settings. Unselected queue sizes are outside this run. A source change prevents the next file from starting.',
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
  decisionHint: 'These choices prepare the remaining list. Use the export action below to request those files. Revised settings require omission of unconfirmed requests.',
  nothingRemaining: 'No files remain in this selected subset. You can close these details or use Restart Selected.',
  remainingHint: 'Export Remaining uses only the selected subset captured for this run, with its reviewed source and settings. Requested and omitted files are excluded.',
  changedHint: 'Export settings or file inclusion changed. Restart Selected uses the current selected subset, settings, and reviewed source.',
  restart: 'Restart Selected',
  remaining: 'Export Remaining',
  restartHint: 'Restart Selected requests only the currently selected files again. Previously requested files listed above, including unconfirmed requests, may download again.',
  selectedMetadata: 'Applied to selected files whose formats carry metadata. Each planned file shows whether entries are included.',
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
export const exportQueueIncludeLabel = (index: number, width: number | null, height: number | null) =>
  'Include export size ' + (index + 1).toString() + ', ' + (width && height ? dimensionText(width, height) : EXPORT_WORKSPACE_COPY.unavailable);
export const exportSelectedCount = (selected: number, queued: number) =>
  countNoun(selected, 'selected file') + ' / ' + countNoun(queued, 'queued file');
export const exportSelectedActionLabel = (selected: number) => 'Export ' + countNoun(selected, 'Selected File');
export const exportSelectedFileSummary = (selected: number, queued: number, fileName: string | null) =>
  exportSelectedCount(selected, queued) + (selected === 1 && fileName ? ' · ' + fileName : '');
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
export const exportPresetDeliveryFormatSummary = (preset: ExportWorkspacePreset) => {
  const delivery = exportPresetDelivery(preset);
  const formats = [preset.format, ...delivery.companions].map((format) => format === 'webp' ? 'WebP' : format.toUpperCase());
  return 'Delivery formats: ' + formats.join(', ') + ' · Authored matte: ' + delivery.authoredBackground;
};
export const exportPresetDeliveryCountSummary = (preset: ExportWorkspacePreset) => {
  const delivery = exportPresetDelivery(preset);
  const included = delivery.included.filter(Boolean).length;
  return countNoun(included, 'selected size') + ' / ' + countNoun(preset.sizes.length, 'retained size')
    + ' · ' + countNoun(included * (delivery.companions.length + 1), 'selected file');
};
export const exportPresetDeliveryLimitSummary = (preset: ExportWorkspacePreset) => {
  const maxBytes = exportPresetDelivery(preset).maxBytes;
  return maxBytes === null ? 'Per-file byte limit: Unlimited' : 'Per-file byte limit: ' + countNoun(maxBytes, 'byte');
};
export const exportSuffixSummary = (scale: string, suffix: string) => scale + ' · ' + (suffix ? 'Suffix: “' + suffix + '”' : 'Automatic suffix');

export const exportUnavailableDimensionLabel = (label: string, reason: string) => label + '. ' + reason;

export const exportActionLabel = (label: string, reason: string | null) => reason ? label + ' — ' + reason : label;

export const exportRecoveryChoiceLabel = (label: string, fileName: string) => label + ' · “' + fileName + '”';
export const exportRecoveryAnnouncement = (fileName: string, decision: 'retry' | 'omit') => decision === 'retry'
  ? '“' + fileName + '” is selected for retry with unchanged settings. Use Export Remaining to request it; a duplicate may download.'
  : '“' + fileName + '” is omitted. Its delivery remains unconfirmed. Other selected files wait for the export action below.';
