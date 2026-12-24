import { useEffect, type RefObject } from 'react';

import type { InlineTextEditState } from './interactionTypes';

interface Ports {
  readonly inlineTextEditRef: RefObject<InlineTextEditState | null>;
  readonly sourceDocumentEditIsActive: () => boolean;
}

/**
 * Asks before the window closes or reloads while typed text or a stroke is still in hand. The photo learns of such an
 * edit only when it is finished, so until then it is not marked unsaved, has no recovery copy, and would go without a word.
 * Not `registerUnloadGuard`, for the reason given at CanvasView's own `beforeunload`.
 */
export function useUnfinishedEditUnloadGuard({ inlineTextEditRef, sourceDocumentEditIsActive }: Ports): void {
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const text = inlineTextEditRef.current;
      // A text box opened and left as it was holds nothing to lose.
      if (text ? text.draft === text.original : !sourceDocumentEditIsActive()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [inlineTextEditRef, sourceDocumentEditIsActive]);
}
