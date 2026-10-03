import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_NAMING_WORKFLOW_COPY = {
  launcher: 'Rename Selected Layers…',
  tooltip: 'Review names for every explicitly selected layer, including hidden and collapsed members',
  unavailable: 'Open or create a document to rename selected layers',
  loading: 'Loading the layer naming review…',
  loadFailed: 'The layer naming review could not load. Close it and try again when connected.',
  retired: 'This review is no longer current. Your draft names remain here. Close it and review the current selection before renaming.',
  refused: 'No names were changed. Close this review and inspect Layers before trying again.',
  uncertain: 'The naming result could not be confirmed. Inspect Layers and History before making another edit.',
  noChange: 'The proposed names are unchanged. No Undo step was added.',
  applied: (count: number) => `Renamed ${countNoun(count, 'layer')} in one Undo step.`,
  close: 'Close',
} as const;
