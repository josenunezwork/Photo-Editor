/*
 * CR8 Cut B — the one component `CanvasView` mounts.
 *
 * It exists so the eager seam in `CanvasView.tsx` is a single `lazy(() =>
 * import('./editor-coach-lazy/EditorGuardSurface'))` and a props object:
 * everything the Guard is — the controller, the cache, the evaluator edge, the
 * copy, the commit — stays inside `editor-coach-lazy/` and is fetched only
 * after a committed editor edit.
 *
 * It renders nothing at all until the controller has a measured sentence, so a
 * mount costs one hook call and no DOM.
 */
import type { ReactNode } from 'react';

import { EditorGuardLine } from './EditorGuardLine';
import {
  useEditorGuardController,
  type EditorGuardObservationV1,
  type EditorGuardPortsV1,
} from './useEditorGuardController';

export interface EditorGuardSurfacePropsV1 {
  readonly observation: EditorGuardObservationV1;
  readonly ports: EditorGuardPortsV1;
}

export function EditorGuardSurface({ observation, ports }: EditorGuardSurfacePropsV1): ReactNode {
  const guard = useEditorGuardController(observation, ports);
  if (!guard.visible) return null;
  return (
    <EditorGuardLine
      busy={guard.busy}
      detail={guard.detail}
      offer={guard.offer}
      onClearSuppressions={guard.onClearSuppressions}
      onCommit={guard.onCommit}
      onReturn={guard.onReturn}
      onStage={guard.onStage}
      onSuppress={guard.onSuppress}
      refusalText={guard.refusalText}
      statusText={guard.statusText}
      suppressibleCode={guard.suppressibleCode}
      suppressionsActive={guard.suppressionsActive}
    />
  );
}

// The tool hints load through this file, so they join its first-use chunk instead of an `assets/` one every install stores.
export { ToolHint } from './ToolHint';

export default EditorGuardSurface;
