import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { sendCardOwnsPageEscape } from '@/ui/automation/agentRun/generalImage/generalImageSendCardKeys';

const ASK_BOX = '[data-ask-composer="true"]';

const usable = (element: HTMLElement | null): element is HTMLElement => element !== null && element.isConnected
  && !element.matches(':disabled') && !element.closest('[hidden], [inert], [aria-hidden="true"]');

/**
 * Leaving the set review by the keyboard. The review opens while focus stays on the control that started it (Ask's box,
 * a repeat offer) or falls to the page, and Escape there means the review too: the box clears its words first, and an
 * open list, menu or dialog keeps its own Escape. `leave` closes and then gives focus back to that control, or to Ask's
 * box when it is gone; focus the person has moved somewhere else is left alone.
 */
export function useAskSetReviewLeave({ shown, surface, escape, onClose }: Readonly<{
  shown: boolean; surface: RefObject<HTMLElement | null>; /** What Escape does now; the review sets it as it draws. */ escape: RefObject<(() => void) | null>; onClose: () => void;
}>): () => void {
  const opener = useRef<HTMLElement | null>(null);
  const leaving = useRef(false);
  useLayoutEffect(() => {
    if (!shown) return undefined;
    leaving.current = false;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && !surface.current?.contains(active)) opener.current = active;
    return undefined;
  }, [shown, surface]);
  useEffect(() => {
    if (!shown) return undefined;
    return () => {
      if (!leaving.current) return;
      leaving.current = false;
      const from = opener.current;
      opener.current = null;
      const active = document.activeElement;
      if (active !== null && active !== document.body && active !== document.documentElement) return;
      focusUnlessTyping(usable(from) ? from : document.querySelector<HTMLElement>(ASK_BOX));
    };
  }, [shown]);
  // On the document, so the box and Ask's own keys (React's root) go first and the editor's keys (the window) do not run.
  useEffect(() => {
    if (!shown) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      const fromPage = target === document.body || target === document.documentElement;
      if (!fromPage && !(target instanceof Element && target.closest(ASK_BOX))) return;
      // An open send card has its own Escape, and the review never leaves from behind it.
      if (!surface.current || document.querySelector('[data-general-image-send-card]') || !sendCardOwnsPageEscape(surface.current)) return;
      event.preventDefault();
      event.stopPropagation();
      escape.current?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [shown, surface, escape]);
  return useCallback(() => { leaving.current = true; onClose(); }, [onClose]);
}
