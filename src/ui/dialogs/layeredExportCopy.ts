import type { LayeredExportMode } from '@/lib/project/layeredExportWorkflow';
import { countNoun } from '@/lib/shell/copyFormat';

export const LAYERED_EXPORT_DIALOG_COPY = {
  title: 'Layered Export',
  description: 'Prepare a file from the current document, review its format changes, then choose whether to download it.',
  fileName: 'File name',
  prepare: 'Prepare Export',
  changeSettings: 'Change Export Settings',
  keepReference: 'Keep Report as Reference',
  replaceReference: 'Replace Reference',
  clearReference: 'Clear Reference',
  currentPreparedFile: 'Current Prepared File',
  referenceReport: 'Reference Report',
  referenceHelp: 'Keeps only this report’s metadata, to compare with your next export in this visit. Closing clears the reference.',
  historicalReport: 'Historical report only. The reference retains no prepared file and cannot be used to download one.',
  comparisonHelp: 'Each report describes its own source capture. Matching names or revisions do not establish identical content. Format warnings are not a score or a measure of equivalence. Download Export uses only the current prepared file.',
  referenceKept: 'Report kept as a historical reference. This action did not prepare a file or request a download.',
  referenceReplaced: 'Historical reference replaced with the current report. This action did not prepare a file or request a download.',
  referenceCleared: 'Historical reference cleared. The current export is unchanged.',
  referenceTooLarge: `This complete report exceeds the reference limit of ${countNoun(256, 'warning')} or ${countNoun(65_536, 'UTF-16 text unit')}. The reference is unchanged; the complete current report remains available.`,
  download: 'Download Export',
  cancel: 'Cancel',
  discard: 'Discard Export',
  done: 'Done',
  preparing: 'Preparing the export. Closing this review cancels delivery; preparation will release its document controls before finishing.',
  releasing: 'Discarding the prepared file. Waiting for preparation to finish releasing it before you change settings. No download will be requested.',
  reviseHelp: 'Change Export Settings discards this prepared file; the next Prepare Export uses the current document.',
  fileNameHelp: 'Your name stays as entered when you change formats. Review the final file name after preparation.',
  nativeProject: 'Use Save Project to keep all your layers and edits.',
  ready: 'Ready to review. Later document edits will not change this prepared file.',
  requesting: 'Requesting the download…',
  requested: 'Sent to your browser’s downloads. Check your browser downloads; saving to disk is not confirmed. Close this review and open Layered Export again to prepare another file.',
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
  reportWarnings: (reference: boolean, count: number) => `${reference ? 'Reference report' : 'Current prepared file'}: ${countNoun(count, 'format warning')}`,
  capturedRevision: (revision: number) => `Captured revision ${revision.toString()}`,
  selectedOnly: (count: number) => count === 1 ? 'Only the selected layer' : `Only the ${countNoun(count, 'selected layer')}`,
  formatName: (mode: LayeredExportMode) => mode === 'svg' ? 'SVG (.svg)' : mode === 'photoshop' ? 'Photoshop (.psd)'
    : mode === 'flattened-openraster' ? 'OpenRaster — Flattened (.ora)' : 'OpenRaster (.ora)',
  formatHelp: (mode: LayeredExportMode) => mode === 'svg'
    ? 'Shapes and text stay sharp at every size. Photos go in as pictures.'
    : mode === 'photoshop'
    ? 'Exports supported layers and properties for Photoshop interchange. Some editing features may change; review the encoder’s warnings before downloading.'
    : mode === 'flattened-openraster'
      ? 'Preserves the rendered appearance in one raster layer. Source layers and effects cannot be edited separately in this file.'
      : 'Keeps separate raster layers for OpenRaster interchange. Masks, effects and transforms may not carry over; review the encoder’s warnings before downloading.',
  flattened: 'This export preserves the rendered appearance in one raster layer. Editable source structure is intentionally flattened.',
} as const;
