import { useLayoutEffect, useRef } from 'react';
import type { DemonstrationWorkspaceControllerV1 } from './demonstrationWorkspaceController';

/** Departure closes the private review; returning never re-arms an old range or focus gesture. */
export function useDemonstrationForeground(controller: DemonstrationWorkspaceControllerV1, foreground: boolean,
  armed: boolean, isForeground?: () => boolean) {
  const generation = useRef(0);
  const live = useRef({ controller, foreground, isForeground });
  useLayoutEffect(() => { live.current = { controller, foreground, isForeground }; }, [controller, foreground, isForeground]);
  const current = () => {
    const held = live.current;
    if (held.controller !== controller || !held.foreground || document.hidden || !document.hasFocus()) return false;
    try { return held.isForeground?.() ?? true; } catch { return false; }
  };
  useLayoutEffect(() => {
    generation.current += 1;
    if (!foreground) { controller.close(); return; }
    if (!armed) return;
    const depart = () => { generation.current += 1; controller.close(); };
    const visibility = () => { if (document.hidden) depart(); };
    window.addEventListener('pagehide', depart);
    window.addEventListener('blur', depart);
    document.addEventListener('visibilitychange', visibility);
    if (document.hidden || !document.hasFocus()) depart();
    return () => {
      window.removeEventListener('pagehide', depart);
      window.removeEventListener('blur', depart);
      document.removeEventListener('visibilitychange', visibility);
      generation.current += 1;
      controller.close();
    };
  }, [armed, controller, foreground]);
  return { current, capture: () => generation.current, owns: (captured: number) => generation.current === captured && current() };
}
