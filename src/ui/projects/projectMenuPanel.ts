import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

// Types only: the opener's own code loads with the panels, not with the page.
import type { ProjectMenuOpener, WaitingMenuChoice } from './projectMenuOpener';

const openSurfaces = () => Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]'));

/** Forgotten when the project changes, on Escape, on a click on any other control, or once another surface is open. */
export function useWaitingMenuChoice(projectId: string): WaitingMenuChoice {
  const choice = useMemo(() => {
    let chosen = null as { openRef: ProjectMenuOpener['openRef']; before: readonly Element[] } | null;
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      // Try Again on a failed panel's notice keeps the choice.
      if (target?.closest('[data-surface-notice]')) return;
      if (target?.closest('button,a,input,select,textarea,[role^="menuitem"],[role="option"]')) forget();
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') forget(); };
    const forget = () => {
      chosen = null;
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
    return {
      wait: (openRef: ProjectMenuOpener['openRef']) => {
        chosen = { openRef, before: openSurfaces() };
        document.addEventListener('click', onClick, true);
        document.addEventListener('keydown', onKeyDown, true);
      },
      take: (openRef: ProjectMenuOpener['openRef']) => {
        if (chosen?.openRef !== openRef) return false;
        const { before } = chosen;
        forget();
        return openSurfaces().every(surface => before.includes(surface));
      },
      forget,
    };
  }, []);
  // A layout cleanup: it runs before the next project's panel mounts its opener.
  useLayoutEffect(() => choice.forget, [choice, projectId]);
  return choice;
}

/** One menu item and its separately loaded panel: chosen early, the panel opens as it arrives, and a failed load is tried again. */
export function useProjectMenuPanel(waiting: WaitingMenuChoice, menuTriggerRef: RefObject<HTMLButtonElement>) {
  const openRef = useRef<(() => void) | null>(null);
  const [loadRequest, setLoadRequest] = useState(0);
  const opener = useMemo<ProjectMenuOpener>(() => ({ openRef, menuTriggerRef, waiting }), [menuTriggerRef, waiting]);
  const choose = useCallback(() => {
    waiting.forget();
    if (openRef.current) { openRef.current(); return; }
    waiting.wait(openRef);
    setLoadRequest(count => count + 1);
  }, [waiting]);
  return { opener, choose, loadRequest };
}
