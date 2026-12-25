import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from 'react';

import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { startPhotoKeys } from './stepPhoto';

// Without this file the menu keeps the editor's own rows, "Open Recent…" among them.
const SystemMenuFileRows = lazy(() => import('./SystemMenuFileRows')
  .then(({ SystemMenuFileRows: Rows }) => ({ default: Rows }), () => ({ default: () => null })));

/** Fills the system's own menu bar and hears the keys that go with its tabs. Mounted only where there is one (the Mac app). */
export function SystemMenuSeat() {
  const actions = useCanvasActions();
  const latestActions = useRef(actions);
  latestActions.current = actions;
  useLayoutEffect(() => startPhotoKeys(() => latestActions.current), []);
  useEffect(() => {
    const { systemMenu } = getPlatformHost().window;
    if (!systemMenu) return;
    let stop = null as (() => void) | null;
    let gone = false;
    // A file that fails to load leaves the system's own items; the editor's menus in the page still work.
    void import('./systemMenu').then(({ startSystemMenu }) => {
      if (!gone) stop = startSystemMenu(systemMenu, () => latestActions.current);
    }, () => undefined);
    return () => { gone = true; stop?.(); };
  }, []);
  return getPlatformHost().window.systemMenu ? <Suspense fallback={null}><SystemMenuFileRows /></Suspense> : null;
}
