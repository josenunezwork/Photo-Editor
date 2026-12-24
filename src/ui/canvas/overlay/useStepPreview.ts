import { useCallback, useEffect, useRef } from 'react';

import { CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS } from '@/lib/shell/contextualActionBar';
import type { ContextualCommandSuggestion, ContextualPlacePreview } from '@/lib/shell/contextualCommands';

/** After one suggestion has shown itself, its neighbours answer at once for this long. */
const PREVIEW_WARM_MS = 600;

/** The marks are drawn by code that loads on the first hover, which may end before it arrives. */
export function auditionPlace(place: ContextualPlacePreview): { hide: () => void } {
  let hidden = false;
  let hide: (() => void) | null = null;
  void import('./placePreview').then(({ showPlacePreview }) => {
    if (!hidden) hide = showPlacePreview(place);
  }).catch(() => undefined);
  return { hide: () => { hidden = true; hide?.(); } };
}

/** When a next step shows itself on the photo: after a short rest on its button, at once for its neighbours, never past the button's life. */
export function useStepPreview(onPreview: ((suggestion: ContextualCommandSuggestion | null) => void) | undefined) {
  const timerRef = useRef<number | null>(null);
  const previewingRef = useRef(false);
  const endedAtRef = useRef(-Infinity);
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;

  const endPreview = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (previewingRef.current) {
      previewingRef.current = false;
      endedAtRef.current = performance.now();
      onPreviewRef.current?.(null);
    }
  }, []);

  const schedulePreview = useCallback((suggestion: ContextualCommandSuggestion) => {
    endPreview();

    if (!suggestion.preview || !onPreviewRef.current) {
      return;
    }

    const show = () => {
      timerRef.current = null;
      previewingRef.current = true;
      onPreviewRef.current?.(suggestion);
    };
    if (performance.now() - endedAtRef.current < PREVIEW_WARM_MS) show();
    else timerRef.current = window.setTimeout(show, CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS);
  }, [endPreview]);

  useEffect(() => endPreview, [endPreview]);

  return { endPreview, schedulePreview };
}
