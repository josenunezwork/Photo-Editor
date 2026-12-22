import { useCallback, useRef, useState, type RefObject } from 'react';

interface Submenu {
  /** For the Radix `Sub`. */
  rootProps: { open: boolean; onOpenChange: (open: boolean) => void };
  /** For its `SubContent`. */
  contentProps: { onEscapeKeyDown: (event: KeyboardEvent) => void; ref: RefObject<HTMLDivElement> };
}

/**
 * One submenu's open state, so Escape closes that submenu and returns to the row that opened it. Radix closes the
 * whole menu on Escape from any depth, and offers no way to close one level short of owning `open`.
 */
export function useSubmenu(): Submenu {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const onEscapeKeyDown = useCallback((event: KeyboardEvent) => {
    event.preventDefault();
    const content = ref.current;
    // Radix names a submenu by its trigger's id.
    const triggerId = content?.getAttribute('aria-labelledby');
    if (triggerId) content?.ownerDocument.getElementById(triggerId)?.focus({ preventScroll: true });
    setOpen(false);
  }, []);
  return { contentProps: { onEscapeKeyDown, ref }, rootProps: { onOpenChange: setOpen, open } };
}
