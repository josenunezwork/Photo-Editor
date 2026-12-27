import type { EditorCommandParamSpec } from '@/lib/automation/recipe/editorCommands';
import { COLOR_RANGE_MODE_OPTIONS } from '@/lib/color/colorRange';
import { REFINEMENT_KINDS, REFINEMENT_RADIUS } from '@/lib/selection/refinementStartRadii';
import { MAX_SAVED_SELECTIONS_PER_DOCUMENT } from '@/model/SavedSelection';

const radius: EditorCommandParamSpec = Object.freeze({ kind: 'number', integer: true, max: REFINEMENT_RADIUS.max, min: REFINEMENT_RADIUS.least, name: 'radius' });
const radiusOnly = Object.freeze([radius]);
/** `slot` counts the saved selections from the top; `mode` is how the two selections join. */
const slotAndMode: readonly EditorCommandParamSpec[] = Object.freeze([
  Object.freeze({ kind: 'enum', name: 'mode', options: Object.freeze(COLOR_RANGE_MODE_OPTIONS.map((option) => option.value)) }),
  Object.freeze({ kind: 'number', integer: true, max: MAX_SAVED_SELECTIONS_PER_DOCUMENT, min: 1, name: 'slot' }),
]);

/** What the commands that change or keep a selection take instead of their window. */
export const SELECTION_COMMAND_VALUES: Readonly<Record<string, readonly EditorCommandParamSpec[]>> = Object.freeze({
  'editor.select.feather': radiusOnly,
  'editor.select.grow': radiusOnly,
  'editor.select.shrink': radiusOnly,
  'editor.select.smooth': radiusOnly,
  'editor.select.border': radiusOnly,
  'editor.select.refine-edge': radiusOnly,
  'editor.select.save-selection': slotAndMode,
  'editor.select.load-selection': slotAndMode,
  'editor.layer.mask-refine-selection': Object.freeze([
    Object.freeze({ kind: 'enum', name: 'adjustment', options: REFINEMENT_KINDS }), radius,
  ]),
});
