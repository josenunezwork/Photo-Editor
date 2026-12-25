import { useEffect, type RefObject } from 'react';

import { hasOpenModalLayer } from '@/lib/shell/focusLayer';
import { givePhotoTheKeyboard } from '@/lib/shell/photoKeyboard';
import { isTextEntryTarget } from '@/lib/shell/shortcutBoundaries';

/**
 * A list whose rows take arrow keys, Space and Delete keeps the keyboard only for somebody who came into it with the
 * keyboard. After a press with the pointer the keys belong to the photo again: arrows nudge, Space pans, letters pick
 * tools. Left on the row, Right walked on to its Delete button and the Space meant to pan pressed it.
 *
 * It follows focus rather than clicks, because a row is focused in many ways that end a press: the press itself, a
 * frame later by the list, a closing row menu, the end of a drag. A rename field keeps its caret.
 */
export function usePressLeavesKeysToPhoto(listRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let cameByKeys = true;
    let lastKey: string | null = null;
    let timer: number | undefined;
    const inList = (target: EventTarget | null) => target instanceof Node && (listRef.current?.contains(target) ?? false);
    const onPointerDown = (event: PointerEvent) => {
      lastKey = null;
      if (inList(event.target)) cameByKeys = false;
    };
    const onKeyDown = (event: KeyboardEvent) => { lastKey = event.key; };
    const handBack = () => {
      const focused = document.activeElement;
      if (cameByKeys || !(focused instanceof HTMLElement) || !inList(focused) || isTextEntryTarget(focused) || hasOpenModalLayer()) return;
      givePhotoTheKeyboard();
    };
    const onFocusIn = (event: FocusEvent) => {
      // A rename field takes the caret however the person came, and says nothing about it.
      if (!inList(event.target) || isTextEntryTarget(event.target)) return;
      const from = event.relatedTarget;
      // Coming back from a row's own menu is still the same visit.
      if (lastKey === 'Tab' || (lastKey !== null && from instanceof Element && from.isConnected && !inList(from) && !from.closest('[role="menu"]'))) cameByKeys = true;
      if (cameByKeys) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(handBack, 0);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [listRef]);
}
