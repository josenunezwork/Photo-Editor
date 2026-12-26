import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';

import { closeBackgroundBlur } from '@/lib/shell/backgroundBlurRequest';

/**
 * Leaving the photo is a click elsewhere: open words are applied, open Background Blur previews close
 * cleanly, and an open lasso trace is closed into its selection. `finishEditsToLeavePhoto` does that
 * before another photo takes the canvas and answers whether this one may be left.
 */
export function useFinishEditsOnLeaving({ finishInlineTextEdit, hubOpen, inlineTextEditRef, photoEditIsActive }: {
  finishInlineTextEdit: () => unknown;
  hubOpen: boolean;
  inlineTextEditRef: { readonly current: unknown };
  photoEditIsActive: (goingToAnotherPhoto: boolean) => boolean;
}): { finishEditsToLeavePhoto: () => boolean; finishLassoTraceRef: MutableRefObject<(() => void) | null> } {
  /** Set by the canvas once its gestures exist, which is after the code that opens photos. */
  const finishLassoTraceRef = useRef<(() => void) | null>(null);
  // On the start screen or a project the words are out of sight, so nothing there could ask to finish them.
  useEffect(() => {
    if (hubOpen) closeBackgroundBlur();
    if (hubOpen && inlineTextEditRef.current) finishInlineTextEdit();
  }, [finishInlineTextEdit, hubOpen, inlineTextEditRef]);
  const finishEditsToLeavePhoto = useCallback((): boolean => {
    closeBackgroundBlur();
    if (inlineTextEditRef.current) finishInlineTextEdit();
    finishLassoTraceRef.current?.();
    return !photoEditIsActive(true);
  }, [finishInlineTextEdit, inlineTextEditRef, photoEditIsActive]);
  return { finishEditsToLeavePhoto, finishLassoTraceRef };
}
