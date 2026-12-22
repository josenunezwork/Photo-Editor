import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';

/**
 * Lets the project page's ⋯ menu open a header popover (Watch Folder…, Schedule…). With one, the popover's own
 * header button shows only while its work is on, the popover anchors under ⋯ when that button is absent, and closing
 * a popover the menu opened (or one whose button went away meanwhile) hands focus back to ⋯.
 */
export interface ProjectMenuOpener {
  /** Filled by the popover with its one opener; the menu item calls it. */
  readonly openRef: MutableRefObject<(() => void) | null>;
  readonly menuTriggerRef: RefObject<HTMLButtonElement>;
  readonly waiting: WaitingMenuChoice;
}

/** The one menu choice made before its panel had loaded. The panel takes it when it arrives. */
export interface WaitingMenuChoice {
  readonly wait: (openRef: ProjectMenuOpener['openRef']) => void;
  /** True once, for the panel whose item was chosen last, unless the person has gone on to something else. */
  readonly take: (openRef: ProjectMenuOpener['openRef']) => boolean;
  readonly forget: () => void;
}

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

export function useProjectMenuOpener(opener: ProjectMenuOpener | undefined, setOpen: (open: boolean) => void) {
  const fromMenu = useRef(false);
  const openRef = opener?.openRef;
  const waiting = opener?.waiting;
  useEffect(() => {
    if (!openRef) return;
    openRef.current = () => { fromMenu.current = true; setOpen(true); };
    if (waiting?.take(openRef)) openRef.current();
    return () => { openRef.current = null; };
  }, [openRef, setOpen, waiting]);
  return {
    /** The header button opened it: its focus returns there as before. */
    onOpenChange: (next: boolean) => { if (next) fromMenu.current = false; setOpen(next); },
    onCloseAutoFocus: (event: Event, headerShown: boolean) => {
      const toMenu = opener !== undefined && (fromMenu.current || !headerShown);
      fromMenu.current = false;
      if (!toMenu) return;
      event.preventDefault();
      opener.menuTriggerRef.current?.focus();
    },
  };
}
