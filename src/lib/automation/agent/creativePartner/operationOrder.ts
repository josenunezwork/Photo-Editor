import type { CreativeAssignmentOperationV1 } from './assignmentTypes';

/**
 * Canonical operation order, the same as the validation table's. Written out because reading it from
 * `assignmentValidation` pulls the Ask download into `lightBackground`, which the installed editor uses.
 */
export const CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1: readonly CreativeAssignmentOperationV1['kind'][] = Object.freeze([
  'exposure', 'curves', 'brightness-contrast', 'temperature', 'vibrance', 'clarity', 'gaussian-blur', 'sharpen',
  'vignette', 'film-grain', 'sepia', 'glow', 'invert', 'shadows-highlights', 'color-range', 'recolor', 'split-tone',
  'crop', 'straighten', 'denoise', 'frame-subject', 'floor-shadow', 'color-fill', 'mark-removal', 'pixelate',
  'layer-from-area',
]);
