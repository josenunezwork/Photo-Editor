import type { EditorCommandParamSpec } from '@/lib/automation/recipe/editorCommands';
import { COLOR_RANGE_MODE_OPTIONS } from '@/lib/color/colorRange';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { REFINEMENT_KINDS, REFINEMENT_RADIUS } from '@/lib/selection/refinementStartRadii';
import { MAX_SAVED_SELECTIONS_PER_DOCUMENT } from '@/model/SavedSelection';

const radius: EditorCommandParamSpec = Object.freeze({ kind: 'number', integer: true, max: REFINEMENT_RADIUS.max, min: REFINEMENT_RADIUS.least, name: 'radius' });
const radiusOnly = Object.freeze([radius]);
const modeOption: EditorCommandParamSpec = Object.freeze({ kind: 'enum', name: 'mode', options: Object.freeze(COLOR_RANGE_MODE_OPTIONS.map((option) => option.value)) });
/** `slot` counts the saved selections from the top; `mode` is how the two selections join. */
const slotAndMode: readonly EditorCommandParamSpec[] = Object.freeze([
  modeOption,
  Object.freeze({ kind: 'number', integer: true, max: MAX_SAVED_SELECTIONS_PER_DOCUMENT, min: 1, name: 'slot' }),
]);
const whole = (name: string, min: number, max: number): EditorCommandParamSpec => Object.freeze({ kind: 'number', integer: true, max, min, name });

/** What the commands that change or keep a selection take instead of their window. */
export const SELECTION_COMMAND_VALUES: Readonly<Record<string, readonly EditorCommandParamSpec[]>> = Object.freeze({
  'editor.select.rectangle': Object.freeze([
    whole('x', 0, MAX_PROJECT_DIMENSION),
    whole('y', 0, MAX_PROJECT_DIMENSION),
    whole('width', 1, MAX_PROJECT_DIMENSION),
    whole('height', 1, MAX_PROJECT_DIMENSION),
    modeOption,
  ]),
  // Finds the sky and selects it; nothing is changed when the photo has none.
  'editor.select.sky': Object.freeze([Object.freeze({ ...modeOption, default: 'replace' })]),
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
