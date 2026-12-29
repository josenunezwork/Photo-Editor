import { useCallback, useEffect, useRef } from 'react';

import type { ContextRestoreOutcome } from './contextRestoreApply';

/**
 * The display may come back while a photo is being changed. Nothing may be published under that change, so the restore
 * is refused, and the browser tells only once that the display is back: the restore is asked for again when the change ends.
 * Answers whether this outcome waits for that.
 */
export function useRestoreAfterPhotoChange(changingPhoto: boolean, restoreAgain: () => void): (outcome: ContextRestoreOutcome) => boolean {
  const waits = useRef(false);
  const again = useRef(restoreAgain);
  again.current = restoreAgain;
  useEffect(() => {
    if (changingPhoto || !waits.current) return;
    waits.current = false;
    again.current();
  }, [changingPhoto]);
  return useCallback((outcome) => {
    waits.current = outcome.kind === 'none' && outcome.reason === 'tab-transition';
    return waits.current;
  }, []);
}
