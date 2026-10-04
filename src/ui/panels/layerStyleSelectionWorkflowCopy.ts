import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_STYLE_SELECTION_WORKFLOW_COPY = {
  launcher: 'Style Selected Layers…',
  tooltip: 'Review one complete style preset for every explicitly selected layer',
  unavailable: 'Open or create a document to style selected layers',
  loading: 'Loading the selected layer style review…',
  loadFailed: 'The style review could not load. Close it and try again when connected.',
  retired: 'This review is no longer current. Its captured settings remain here. Close it and review the current selection before applying.',
  refused: 'No style preset was applied. Close this review and inspect Layers before trying again.',
  uncertain: 'The style result could not be confirmed. Inspect Layers, Inspector and History before making another edit.',
  noChange: 'This preset contains no styles. Nothing changed and no Undo step was added.',
  applied: (count: number) => `Applied the complete style preset to ${countNoun(count, 'layer')} in one Undo step.`,
  close: 'Close',
} as const;
