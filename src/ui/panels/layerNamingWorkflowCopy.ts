import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_NAMING_WORKFLOW_COPY = {
  launcher: 'Rename Selected Layers…',
  tooltip: 'Rename every selected layer, including hidden ones and ones in closed groups',
  unavailable: 'Open or create a document to rename selected layers',
  loading: 'Loading the layer naming review…',
  loadFailed: 'Rename Selected Layers could not load. Check your connection, then close this and try again.',
  retired: 'The selection changed. Close this and try again.',
  refused: 'No names were changed. Close this and check Layers before trying again.',
  uncertain: 'Could not confirm the new names. Check Layers and History before trying again.',
  noChange: 'The proposed names are unchanged. No Undo step was added.',
  applied: (count: number) => `Renamed ${countNoun(count, 'layer')} in one Undo step.`,
  close: 'Close',
} as const;
