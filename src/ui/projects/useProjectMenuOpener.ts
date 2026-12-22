import { useEffect, useRef } from 'react';

import { takeWaitingMenuPick, type ProjectMenuOpener } from './projectMenuOpener';

/** The popover's side of the menu opener; it loads with the popovers. */
export function useProjectMenuOpener(opener: ProjectMenuOpener | undefined, setOpen: (open: boolean) => void) {
  const fromMenu = useRef(false);
  const openRef = opener?.openRef;
  useEffect(() => {
    if (!openRef) return;
    openRef.current = () => { fromMenu.current = true; setOpen(true); };
    if (takeWaitingMenuPick(openRef)) openRef.current();
    return () => { openRef.current = null; };
  }, [openRef, setOpen]);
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
