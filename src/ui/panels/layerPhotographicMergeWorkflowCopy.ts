import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_PHOTOGRAPHIC_MERGE_WORKFLOW_COPY = {
  launcher: 'Photographic Merge…',
  tooltip: 'Line up and combine 2 to 8 selected photos for HDR, focus, or crowd removal, or 4 to 12 for less noise',
  unavailable: 'Open a photo to use Photographic Merge',
  loading: 'Opening Photographic Merge…',
  loadFailed: 'Photographic Merge could not load. Check your connection, then close this and try again.',
  close: 'Close',
  cancel: 'Cancel',
  fresh: 'Review Current Selection',
  busy: 'Preparing the merge…',
  retired: 'The layers changed while this was open. Review the current selection again.',
  refused: 'The merge did not start. Check the selection and canvas, then try again.',
  selectionResult: 'Select 2 to ' + countNoun(8, 'visible photo layer') + ' (or up to 12 for Less Noise) and nothing else, then try again.',
  memoryResult: 'These layers need more memory than a merge can use, so nothing changed. Select fewer layers or scale the image down.',
  loadResult: 'The merge could not load. Nothing changed. Check your connection and try again.',
  noMatchResult: 'These photos do not show the same scene, so nothing was merged.',
  uncertain: 'Could not confirm the merge. Check Layers and History before trying again.',
  confirmed: (name: string, count: number) => 'Created “' + name + '” from ' + countNoun(count, 'layer') + '.',
} as const;
