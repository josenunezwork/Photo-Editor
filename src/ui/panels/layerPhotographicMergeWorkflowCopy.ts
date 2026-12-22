import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY = {
  launcher: 'Photographic Merge…',
  tooltip: 'Combine 2 to 8 selected photos for better exposure or sharper focus',
  unavailable: 'Open or create a document to review a photographic merge',
  loading: 'Loading photographic merge review…',
  loadFailed: 'The review could not load. Close it and open a fresh review when available.',
  close: 'Close',
  done: 'Done',
  fresh: 'Review Current Selection',
  busy: 'Preparing the merge. Closing now cancels it, unless the calculation has already started.',
  retired: 'The layers changed while this was open. Review the current selection again.',
  unavailableResult: 'The merge did not start. Check the selection and canvas, then try again.',
  selectionResult: 'The entire selection must contain 2 to ' + countNoun(8, 'visible raster layer') + '.',
  memoryResult: 'The reviewed selection exceeds an existing merge memory limit. Select fewer layers or scale the image down before opening a fresh review.',
  loadResult: 'The merge could not load. Nothing changed. Try again in a moment.',
  unconfirmed: 'Could not confirm the merge. Check Layers and History before trying again.',
  confirmed: (name: string, count: number) => 'Created “' + name + '” from ' + countNoun(count, 'layer') + '. You can undo it.',
} as const;
