import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY = {
  launcher: 'Photographic Merge…',
  tooltip: 'Combine 2 to 8 selected photos for better exposure or sharper focus',
  unavailable: 'Open a photo to use Photographic Merge',
  loading: 'Opening Photographic Merge…',
  loadFailed: 'Photographic Merge could not load. Nothing changed. Close this and try again in a moment.',
  close: 'Close',
  done: 'Done',
  fresh: 'Review Current Selection',
  busy: 'Preparing the merge. Closing now cancels it, unless the calculation has already started.',
  retired: 'The layers changed while this was open. Review the current selection again.',
  unavailableResult: 'The merge did not start. Check the selection and canvas, then try again.',
  selectionResult: 'Select 2 to ' + countNoun(8, 'visible photo layer') + ' and nothing else, then try again.',
  memoryResult: 'These layers need more memory than a merge can use, so nothing changed. Select fewer layers or scale the image down.',
  loadResult: 'The merge could not load. Nothing changed. Try again in a moment.',
  unconfirmed: 'Could not confirm the merge. Check Layers and History before trying again.',
  confirmed: (name: string, count: number) => 'Created “' + name + '” from ' + countNoun(count, 'layer') + '. You can undo it.',
} as const;
