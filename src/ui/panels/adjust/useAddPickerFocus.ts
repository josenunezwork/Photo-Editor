import { useEffect, type RefObject } from 'react';

/**
 * The Add effect and Add layer style lists: opening one puts the cursor in its search field, the marked row is
 * always one the search still shows, and it stays in view.
 */
export function useAddPickerFocus<Type extends string>(
  open: boolean,
  visible: readonly { readonly type: Type }[],
  activeType: Type | null,
  setActiveType: (type: Type | null) => void,
  searchInputRef: RefObject<HTMLInputElement | null>,
  activeButtonRef: RefObject<HTMLButtonElement | null>,
): void {
  useEffect(() => {
    if (!open) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [open, searchInputRef]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const activeStillVisible = activeType ? visible.some((option) => option.type === activeType) : false;
    const nextActiveType = activeStillVisible ? activeType : (visible[0]?.type ?? null);

    if (nextActiveType !== activeType) {
      setActiveType(nextActiveType);
    }
  }, [activeType, open, setActiveType, visible]);

  useEffect(() => {
    if (!open || !activeType) {
      return;
    }

    activeButtonRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeButtonRef, activeType, open]);
}
