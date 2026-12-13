import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { LayerAlignmentBlock } from '@/lib/layer/layerAlignment';
import type { LayerAlignKind, LayerAlignTarget } from '@/lib/layer/layerAlign';
import type { Point } from '@/model/types';

const BLOCKS: Record<LayerAlignmentBlock, string> = {
  group: 'A group cannot be aligned here. Select the layers inside it instead.',
  adjustment: 'An adjustment layer cannot be aligned. Deselect it in Layers.',
  locked: 'This layer is locked. Unlock or deselect it in Layers, then try again.',
  'ancestor-locked': 'A group it sits in is locked. Unlock that group or deselect this layer, then try again.',
  geometry: 'This layer has invalid position or transform geometry. Inspect it in Layers before opening a new review.',
  ancestry: 'This layer’s group could not be read. Check Layers, then try again.',
};
export const LAYER_ALIGNMENT_REVIEW_COPY = {
  title: 'Align Selected Layers',
  description: 'Every selected layer, top to bottom, including ones hidden by filters or inside closed groups.',
  behavior: 'Each layer lines up with the chosen reference on its own, in one Undo step. Nothing moves until you choose Align Layers.',
  geometry: 'Alignment uses each layer’s box, not its visible pixels. Rotation, perspective, masks and effects do not change the aligned edge.',
  selectionBounds: 'Current Selection Bounds uses the rectangle around the selection, even for irregular or feathered selections.',
  complete: 'If any selected layer can’t be aligned, nothing moves. Fix or deselect that layer in Layers first.',
  reference: 'Reference',
  position: 'Alignment',
  targets: { canvas: 'Canvas', selection: 'Current Selection Bounds' } satisfies Record<LayerAlignTarget, string>,
  kinds: { left: 'Left', 'horizontal-center': 'Horizontal Center', right: 'Right', top: 'Top', 'vertical-center': 'Vertical Center', bottom: 'Bottom' } satisfies Record<LayerAlignKind, string>,
  canvasUnavailable: 'The canvas bounds are invalid. Close this review and inspect the document.',
  selectionUnavailable: 'There are no valid current selection bounds. Choose Canvas or close this review and create a selection.',
  invalid: 'The selected layers could not be read. Close this and check Layers before trying again.',
  blocked: 'Some selected layers can’t be aligned. See why below, then close this and change the selection in Layers.',
  proposalInvalid: 'The proposed positions could not be confirmed. Close this review and inspect the transforms before trying again.',
  hidden: 'Hidden here or inside a hidden group',
  collapsed: 'Inside a collapsed group',
  transformed: 'Rotated or reshaped: aligned by its box',
  current: 'Current position',
  proposed: 'Proposed position',
  changes: 'Position changes',
  unchanged: 'Position unchanged',
  unavailable: 'Unavailable for this reference',
  close: 'Cancel',
  done: 'Close',
  apply: 'Align Layers',
  members: (count: number) => countNoun(count, 'selected layer'),
  changed: (count: number) => `${countNoun(count, 'layer')} will move.`,
  identity: (id: string) => `Layer ID: ${id}`,
  unknownAncestry: (name: string) => `${name} (group unknown)`,
  coordinates: (point: Point) => `X ${point.x} px, Y ${point.y} px`,
  bounds: (x: number, y: number, w: number, h: number) => `X ${x} px, Y ${y} px; ${dimensionText(w, h)}`,
  block: (reason: LayerAlignmentBlock) => BLOCKS[reason],
} as const;
