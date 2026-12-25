import { useEffect, useRef, type RefObject } from 'react';

/**
 * The Add effect and Add layer style lists: opening one puts the cursor in its search field, the marked row is
 * always one the search still shows, and a row marked from the keyboard is scrolled into view. A row the pointer
 * marked never is: the list would move under the pointer and the press would add its neighbour.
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

  const markedByPointer = useRef(false);
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = () => { markedByPointer.current = true; };
    const onKey = () => { markedByPointer.current = false; };
    onKey();
    window.addEventListener('pointermove', onPointer, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointermove', onPointer, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !activeType || markedByPointer.current) {
      return;
    }

    activeButtonRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeButtonRef, activeType, open]);
}
