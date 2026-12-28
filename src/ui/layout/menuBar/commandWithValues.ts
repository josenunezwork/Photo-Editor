import { isEditorCommandParameters, type EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';

/**
 * One command, two ways in: with validated parameters from an automation caller
 * it runs headlessly; with anything else (no argument or a menu DOM Event) it
 * runs the person's UI path.
 */
export function commandWithValues(
  open: () => unknown,
  runWithValues: (values: EditorCommandParameters) => unknown,
): (values?: unknown) => unknown {
  return (values) => (isEditorCommandParameters(values) ? runWithValues(values) : open());
}
