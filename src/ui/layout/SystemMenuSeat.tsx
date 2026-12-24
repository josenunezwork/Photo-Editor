import { useEffect, useRef } from 'react';

import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { CommandList } from './systemMenu';

/** Fills the system's own menu bar. Mounted only where there is one (the Mac app). */
export function SystemMenuSeat({ registry }: { registry: CommandList }) {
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
