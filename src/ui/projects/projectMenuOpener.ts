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
  /** True while a press waits for the popover, whose code loads after the page. It opens as soon as it is there. */
  readonly pressedRef?: MutableRefObject<boolean>;
}

/** The menu item's press. */
export function pressProjectMenuOpener({ openRef, pressedRef }: ProjectMenuOpener): void {
  if (openRef.current) openRef.current();
  else if (pressedRef) pressedRef.current = true;
}

export function useProjectMenuOpener(opener: ProjectMenuOpener | undefined, setOpen: (open: boolean) => void) {
  const fromMenu = useRef(false);
  const openRef = opener?.openRef;
  const pressedRef = opener?.pressedRef;
  useEffect(() => {
    if (!openRef) return;
    openRef.current = () => { fromMenu.current = true; setOpen(true); };
    if (pressedRef?.current) {
      pressedRef.current = false;
      openRef.current();
    }
    return () => { openRef.current = null; };
  }, [openRef, pressedRef, setOpen]);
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
