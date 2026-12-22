import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';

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
