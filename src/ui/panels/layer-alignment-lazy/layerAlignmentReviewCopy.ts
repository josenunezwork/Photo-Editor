import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { LayerAlignmentBlock } from '@/lib/layer/layerAlignment';
import type { LayerAlignKind, LayerAlignTarget } from '@/lib/layer/layerAlign';
import type { Point } from '@/model/types';

const BLOCKS: Record<LayerAlignmentBlock, string> = {
  group: 'A group cannot be aligned here. Revise the explicit selection in Layers to choose its members.',
  adjustment: 'An adjustment layer cannot be aligned here. Remove it from the explicit selection in Layers.',
  locked: 'This layer is locked. Revise the selection or explicitly unlock it in Layers before opening a new review.',
  'ancestor-locked': 'An ancestor group is locked. Revise the selection or explicitly unlock that group in Layers before opening a new review.',
  geometry: 'This layer has invalid position or transform geometry. Inspect it in Layers before opening a new review.',
  ancestry: 'This layer’s ancestry could not be confirmed. Inspect the stack in Layers before opening a new review.',
};
export const LAYER_ALIGNMENT_REVIEW_COPY = {
  title: 'Align Selected Layers',
  description: 'Review every explicitly selected member from top to bottom, including members outside the filtered view or inside collapsed groups.',
  behavior: 'Align each member independently to the chosen reference in one Undo step. Choices stage positions only; the document changes when you apply them.',
  geometry: 'Alignment uses each layer’s stored position and size. Rotation, perspective silhouettes, mask coverage and effect extents do not define the aligned edge. Perspective corners move by the same position delta.',
  selectionBounds: 'Current Selection Bounds uses the selection’s bounding rectangle, including irregular and feathered selections; it does not align to coverage contours.',
  complete: 'Every selected member must be eligible. A blocked member prevents the complete alignment; nothing is skipped or unlocked.',
  reference: 'Reference',
  position: 'Alignment',
  targets: { canvas: 'Canvas', selection: 'Current Selection Bounds' } satisfies Record<LayerAlignTarget, string>,
  kinds: { left: 'Left', 'horizontal-center': 'Horizontal Center', right: 'Right', top: 'Top', 'vertical-center': 'Vertical Center', bottom: 'Bottom' } satisfies Record<LayerAlignKind, string>,
  canvasUnavailable: 'The canvas bounds are invalid. Close this review and inspect the document.',
  selectionUnavailable: 'There are no valid current selection bounds. Choose Canvas or close this review and create a selection.',
  invalid: 'The exact selected members and their ancestry could not be reviewed. Close this review and inspect Layers before trying again.',
  blocked: 'Some selected members cannot be aligned. Review their guidance below, then close this review to revise the selection in Layers.',
  proposalInvalid: 'The proposed positions could not be confirmed. Close this review and inspect the transforms before trying again.',
  hidden: 'Hidden here or inside a hidden group',
  collapsed: 'Inside a collapsed group',
  transformed: 'Transformed member: alignment uses its stored box',
  current: 'Current position',
  proposed: 'Proposed position',
  changes: 'Position changes',
  unchanged: 'Position unchanged',
  unavailable: 'Unavailable for this reference',
  close: 'Cancel',
  done: 'Close',
  apply: 'Align Layers',
  members: (count: number) => countNoun(count, 'explicitly selected member'),
  changed: (count: number) => `${countNoun(count, 'layer')} will move.`,
  identity: (id: string) => `Layer ID: ${id}`,
  unknownAncestry: (name: string) => `Unconfirmed ancestry: ${name}`,
  coordinates: (point: Point) => `X ${point.x} px, Y ${point.y} px`,
  bounds: (x: number, y: number, w: number, h: number) => `X ${x} px, Y ${y} px; ${dimensionText(w, h)}`,
  block: (reason: LayerAlignmentBlock) => BLOCKS[reason],
} as const;
