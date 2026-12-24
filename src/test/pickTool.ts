import { act } from '@testing-library/react';

import type { ToolId } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';

/**
 * Picks a tool without the tool rail, for a test that is not about the rail. Focus stays where it was, whereas a
 * press on the rail leaves it on the button. Not named `use…`, which lint reads as a React hook.
 */
export function pickTool(id: ToolId): void {
  act(() => useEditorStore.getState().setActiveTool(id));
}
