import type { LayeredExportMode } from '@/lib/project/layeredExportWorkflow';
import { countNoun } from '@/lib/shell/copyFormat';

export const LAYERED_EXPORT_DIALOG_COPY = {
  title: 'Layered Export',
  description: 'Prepare a file from the current document, review its format changes, then choose whether to download it.',
  fileName: 'File name',
  prepare: 'Prepare Export',
  changeSettings: 'Change Export Settings',
  download: 'Download Export',
  cancel: 'Cancel',
  discard: 'Discard Export',
  done: 'Done',
  preparing: 'Preparing the export. Closing this review cancels delivery; preparation will release its document controls before finishing.',
  releasing: 'Discarding the prepared file. Waiting for preparation to finish releasing it before you change settings. No download will be requested.',
  reviseHelp: 'Change Export Settings discards this prepared file. Your next Prepare Export uses the current document.',
  settingsHelp: 'Changing the format or file name does not prepare a file. Prepare Export captures the current document for review.',
  fileNameHelp: 'Your name stays as entered when you change formats. Review the final file name after preparation.',
  nativeProject: 'Use Save Project to keep the document’s native editing structure.',
  ready: 'Ready to review. Later document edits will not change this prepared file.',
  requesting: 'Requesting the download…',
  requested: 'Download requested. Check your browser downloads; saving to disk is not confirmed. Close this review and open Layered Export again to prepare another file.',
  unconfirmed: 'The download request could not be confirmed. Check your browser downloads before exporting again. Close this review and open Layered Export again to prepare another file.',
  discarded: 'Prepared export discarded. No download was requested.',
  notRequested: 'No download was requested.',
  failed: 'The export could not be prepared. No download was requested.',
  unavailable: 'The canvas export action is unavailable. Close this review and try again when the canvas is ready.',
  invalidName: 'Enter a file name before preparing the export.',
  capturedSource: 'Captured source',
  preparedFile: 'Prepared file',
  format: 'Format',
  dimensions: 'Dimensions',
  fileSize: 'File size',
  fidelity: 'Format fidelity',
  full: 'No format loss reported',
  lossy: 'Format changes reported',
  noWarnings: 'The encoder reported no format warnings.',
  warnings: (count: number) => countNoun(count, 'format warning'),
  capturedRevision: (revision: number) => `Captured revision ${revision.toString()}`,
  formatName: (mode: LayeredExportMode) => mode === 'photoshop' ? 'Photoshop (.psd)'
    : mode === 'flattened-openraster' ? 'OpenRaster — Flattened (.ora)' : 'OpenRaster (.ora)',
  formatHelp: (mode: LayeredExportMode) => mode === 'photoshop'
    ? 'Exports supported layers and properties for Photoshop interchange. Some editing features may change; review the encoder’s warnings before downloading.'
    : mode === 'flattened-openraster'
      ? 'Preserves the rendered appearance in one raster layer. Source layers and effects cannot be edited separately in this file.'
      : 'Keeps separate raster layers for OpenRaster interchange. Masks, effects and transforms may not carry over; review the encoder’s warnings before downloading.',
  flattened: 'This export preserves the rendered appearance in one raster layer. Editable source structure is intentionally flattened.',
} as const;
