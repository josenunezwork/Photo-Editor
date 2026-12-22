import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_STYLE_SELECTION_WORKFLOW_COPY = {
  launcher: 'Style Selected Layers…',
  tooltip: 'Add one style preset to every selected layer',
  unavailable: 'Open or create a document to style selected layers',
  loading: 'Loading the selected layer style review…',
  loadFailed: 'Style Selected Layers could not load. Check your connection, then close this and try again.',
  retired: 'The selection changed. Close this and try again.',
  refused: 'No style was added. Close this and check Layers before trying again.',
  uncertain: 'Could not confirm the style change. Check Layers and History before trying again.',
  noChange: 'This preset contains no styles. Nothing changed and no Undo step was added.',
  applied: (count: number) => `Styled ${countNoun(count, 'layer')} in one Undo step.`,
  close: 'Close',
} as const;
