import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_ALIGNMENT_WORKFLOW_COPY = {
  launcher: 'Align Selected Layers…',
  tooltip: 'Line up every selected layer, including hidden ones and ones in closed groups',
  unavailable: 'Open or create a document to align selected layers',
  loading: 'Loading the selected layer alignment review…',
  loadFailed: 'Align Selected Layers could not load. Check your connection, then close this and try again.',
  retired: 'The selection changed. Close this and try again.',
  refused: 'Nothing was aligned. Close this and check Layers before trying again.',
  uncertain: 'Could not confirm the alignment. Check Layers and History before trying again.',
  noChange: 'The selected layers are already aligned this way. Nothing changed.',
  applied: (count: number) => `Aligned ${countNoun(count, 'layer')} in one Undo step.`,
  close: 'Close',
} as const;
