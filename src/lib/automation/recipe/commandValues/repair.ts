import type { EditorCommandParamSpec } from '@/lib/automation/recipe/editorCommands';
import { CLEAN_PAGE_MODES, HIDE_PRIVATE_STYLES, REPAIR_AMOUNT, RESTORE_FAULTS, TOUCH_UPS } from '@/lib/repairChoices';

const amount = (name: string, fallback?: number): EditorCommandParamSpec => Object.freeze({
  kind: 'number', integer: true, ...REPAIR_AMOUNT, name, ...(fallback === undefined ? {} : { default: fallback }),
});
const yesOrNo = (name: string): EditorCommandParamSpec => Object.freeze({ kind: 'boolean', name });
const choice = (name: string, options: readonly string[]): EditorCommandParamSpec => Object.freeze({ kind: 'enum', name, options });

/**
 * The commands that find something and repair it in one go. `unsure` takes what the app is not sure about as well; without
 * it, the result names those places and leaves them. Lines under the eyes are drawn by hand, and which face is the best
 * is for a person to say, so the one has no value here and Combine Group Photos has none at all.
 */
export const REPAIR_COMMAND_VALUES: Readonly<Record<string, readonly EditorCommandParamSpec[]>> = Object.freeze({
  'editor.edit.find-specks': [amount('amount')],
  'editor.edit.hide-private-details': [
    choice('style', HIDE_PRIVATE_STYLES), yesOrNo('faces'), yesOrNo('plates'), yesOrNo('writing'), yesOrNo('unsure'),
  ],
  'editor.filter.find-cables-and-wires': [amount('amount')],
  'editor.filter.touch-up-portrait': TOUCH_UPS.filter((id) => id !== 'eyes').map((id) => amount(id)),
  'editor.image.clean-up-page': [choice('look', CLEAN_PAGE_MODES), yesOrNo('findCorners')],
  // A print is laid straight or it is not; every other repair has a strength. Faint lines go by the strength of the lines, and only with
  // `unsure`. Torn corner defaults to 0 because its fill invents pixels.
  'editor.image.restore-old-photo': [...RESTORE_FAULTS.filter((id) => id !== 'faintLines').map((id) => (id === 'angle' ? yesOrNo(id) : amount(id, id === 'torn' ? 0 : undefined))), yesOrNo('unsure')],
});
