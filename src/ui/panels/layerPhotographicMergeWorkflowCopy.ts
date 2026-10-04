import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY = {
  launcher: 'Photographic Merge…',
  tooltip: 'Review every selected layer for exposure fusion or focus stacking',
  unavailable: 'Open or create a document to review a photographic merge',
  loading: 'Loading photographic merge review…',
  loadFailed: 'The review could not load. Close it and open a fresh review when available.',
  close: 'Close',
  done: 'Done',
  fresh: 'Review Current Selection',
  busy: 'Preparing the reviewed merge. Closing retires work that has not started; the pixel calculation cannot be interrupted once it starts.',
  retired: 'This review has retired because its source or foreground context changed. Review the current selection before creating a result.',
  unavailableResult: 'The merge was refused before pixel work started. Review the current selection and canvas before continuing.',
  selectionResult: 'The entire selection must contain 2 to ' + countNoun(8, 'visible raster layer') + '. No selected member was silently excluded.',
  memoryResult: 'The reviewed selection exceeds an existing merge memory limit. Select fewer layers or scale the image down before opening a fresh review.',
  loadResult: 'The merge algorithm could not load. No pixel work started. Open a fresh review when it is available.',
  unconfirmed: 'This merge could not be confirmed. Inspect the layer stack and History before creating another result. Nothing is retried or reversed automatically.',
  confirmed: (name: string, count: number) => 'Created “' + name + '” from ' + countNoun(count, 'layer') + '. The native command is in History and can be reversed with Undo.',
} as const;
