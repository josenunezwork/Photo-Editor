import { countNoun } from '@/lib/shell/copyFormat';

export const LAYER_BLEND_MODE_WORKFLOW_COPY = {
  preview: 'Open the menu, then hover or use the Up and Down Arrow keys to preview blend modes on the canvas. Enter or Space applies. Esc restores.',
  alone: 'Blending needs a layer beneath this one. On its own, most modes hide it.',
  aloneInGroup: 'Blending needs a layer beneath this one in its group. On its own, most modes hide it.',
  backdropSummary: 'Needs content below',
  removesBackdropSummary: 'Removes content below',
  backdrop: (label: string) => `“${label}” needs visible pixels below; add content below or choose Normal if you see checkerboard.`,
  removesBackdrop: (label: string) => `“${label}” removes pixels from layers below; empty areas show checkerboard. Choose Normal to show this layer.`,
  mixed: 'Mixed',
  selection: 'Selection',
  unavailable: 'Remove adjustment layers from the selection before changing blend mode',
  label: (count: number) => `Blend mode for ${countNoun(count, 'selected layer')}`,
  tooltip: (count: number) => `Preview and apply one blend mode to ${countNoun(count, 'selected layer')}`,
  retired: 'The selection changed. Open the menu again.',
  refused: 'Finish the current edit or preview first.',
  uncertain: 'Could not confirm the blend mode change. Check Layers and History before trying again.',
} as const;

export const MIXED_BLEND_MODE_VALUE = '__mixed_blend_mode__';
