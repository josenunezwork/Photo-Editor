import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_ALIGNMENT_WORKFLOW_COPY = {
  launcher: 'Align Selected Layers…',
  tooltip: 'Review alignment for every explicitly selected layer, including hidden and collapsed members',
  unavailable: 'Open or create a document to align selected layers',
  loading: 'Loading the selected layer alignment review…',
  loadFailed: 'The alignment review could not load. Close it and try again when connected.',
  retired: 'This review is no longer current. The reviewed positions remain here. Close it and review the current selection before aligning.',
  refused: 'No alignment was applied. Close this review and inspect Layers before trying again.',
  uncertain: 'The alignment result could not be confirmed. Inspect Layers and History before making another edit.',
  noChange: 'The selected layers are already at the proposed positions. No Undo step was added.',
  applied: (count: number) => `Aligned ${countNoun(count, 'layer')} in one Undo step.`,
  close: 'Close',
} as const;
