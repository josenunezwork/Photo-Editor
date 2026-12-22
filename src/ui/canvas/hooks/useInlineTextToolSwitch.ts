import { useEffect, useRef, type MutableRefObject } from 'react';

import type { ToolId } from '@/model/EditorValueTypes';

import type { InlineTextEditState } from './interactionTypes';

/**
 * Choosing another tool finishes an open text draft, so the new tool acts on the text instead of under its editor.
 * Only a change of tool counts (a double-click opens a draft with Move already active), and a change to Text does
 * not: its options style the open draft.
 */
export function useInlineTextToolSwitch(
  activeTool: ToolId,
  editRef: MutableRefObject<InlineTextEditState | null>,
  commit: () => void,
): void {
  const previousTool = useRef(activeTool);
  useEffect(() => {
    const changed = previousTool.current !== activeTool;
    previousTool.current = activeTool;
    if (changed && activeTool !== 'text' && editRef.current !== null) commit();
  }, [activeTool, commit, editRef]);
}
