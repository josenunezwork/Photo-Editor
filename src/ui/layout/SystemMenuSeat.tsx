import { useEffect, useRef } from 'react';

import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** Fills the system's own menu bar where there is one (the Mac app). Everywhere else it loads nothing. */
export function SystemMenuSeat() {
  const registry = useEditorCommandRegistry();
  const actions = useCanvasActions();
  const latestActions = useRef(actions);
  latestActions.current = actions;
  useEffect(() => {
    const { systemMenu } = getPlatformHost().window;
    if (!systemMenu) return;
    let stop = null as (() => void) | null;
    let gone = false;
    // A file that fails to load leaves the system's own items; the editor's menus in the page still work.
    void import('./systemMenu').then(({ startSystemMenu }) => {
      if (!gone) stop = startSystemMenu(systemMenu, registry, () => latestActions.current);
    }, () => undefined);
    return () => { gone = true; stop?.(); };
  }, [registry]);
  return null;
}
