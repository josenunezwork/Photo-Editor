import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_BLEND_MODE_WORKFLOW_COPY = {
  preview: 'Open the menu, then hover or use the Up and Down Arrow keys to preview blend modes on the canvas. Press Enter or Space to apply. Press Escape to restore.',
  backdropSummary: 'Needs content below',
  removesBackdropSummary: 'Removes content below',
  backdrop: (label: string) => `“${label}” needs visible pixels below; add content below or choose Normal if you see checkerboard.`,
  removesBackdrop: (label: string) => `“${label}” removes pixels from layers below; empty areas show checkerboard. Choose Normal to show this layer.`,
  mixed: 'Mixed',
  selection: 'Selection',
  unavailable: 'Remove adjustment layers from the selection before changing blend mode',
  label: (count: number) => `Blend mode for ${countNoun(count, 'selected layer')}`,
  tooltip: (count: number) => `Preview and apply one blend mode to ${countNoun(count, 'selected layer')}`,
  retired: 'Blend exploration ended because the selection or editing context changed. Open the menu again to review the current selection.',
  refused: 'Blend exploration is unavailable while another edit or preview is active. Finish it before opening this menu again.',
  uncertain: 'The blend change could not be confirmed. Inspect Layers and History before making another edit.',
} as const;

export const MIXED_BLEND_MODE_VALUE = '__mixed_blend_mode__';
