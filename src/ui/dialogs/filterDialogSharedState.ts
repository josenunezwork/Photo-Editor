import { createContext } from 'react';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';

/** What a filter dialog lends its preview, so a preset picked beside the photo sets the dialog's own values. */
export interface FilterDialogValuesPort {
  readonly values: EditorCommandParameters;
  readonly onValuesChange: (next: EditorCommandParameters) => void;
}

/** Null outside a filter dialog: the preview then shows no presets. */
export const FilterDialogValuesContext = createContext<FilterDialogValuesPort | null>(null);
