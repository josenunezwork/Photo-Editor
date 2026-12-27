import { useCallback, useEffect, useRef } from 'react';

import type { Document as EditorDocument } from '@/model/Document';
import type { ToolId, ToolOptionsState } from '@/model/EditorValueTypes';
import { SteadyStrokeHost } from '@/ui/canvas/lazyCanvasEditing';
import { loadSteadyRuntime } from './steadyLoad';
import { isSteadyEnabled } from './steadyOptions';

/** The canvas's one Steady host. `get` makes it, so only a stroke in hand may call it: its code comes with the renderer. */
export function useSteadyHost(document: EditorDocument | null, activeTool: ToolId, toolOptions: ToolOptionsState) {
  const ref = useRef<SteadyStrokeHost | null>(null);
  const get = useCallback(() => (ref.current ??= new SteadyStrokeHost()), []);
  useEffect(() => { if (document && isSteadyEnabled(activeTool, toolOptions)) void loadSteadyRuntime(); }, [activeTool, document, toolOptions]);
  useEffect(() => { ref.current?.cancelLassoSnap(); }, [activeTool, document?.id]);
  useEffect(() => () => ref.current?.disposeAll(), []);
  return { ref, get };
}
