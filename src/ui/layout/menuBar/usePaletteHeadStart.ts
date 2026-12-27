import { useCallback, useLayoutEffect, useRef } from 'react';

import { takeWordsForSearch } from '@/lib/shell/searchFromMenu';

/**
 * Search Commands loads on its first open, and people type the moment they press its keys. Until a dialog is there to
 * take them, those letters would reach the tools behind it ("blur" picks the Brush), so they are kept for the search.
 */
export function usePaletteHeadStart(open: boolean): () => string {
  const typed = useRef('');
  useLayoutEffect(() => {
    if (!open) { typed.current = ''; return; }
    const kept = takeWordsForSearch();
    if (kept) typed.current = kept + typed.current;
    const keep = (event: KeyboardEvent) => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      // The search itself, or the notice that it could not load. The wait has a Close of its own, reached with Tab.
      if (document.querySelector('[role="dialog"]') || (event.target instanceof Element && event.target.closest('[data-dialog-wait]'))) return;
      if (event.key === 'Backspace') typed.current = typed.current.slice(0, -1);
      else if (event.key.length === 1) typed.current += event.key;
      else return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', keep, true);
    return () => window.removeEventListener('keydown', keep, true);
  }, [open]);
  return useCallback(() => {
    const kept = takeWordsForSearch();
    if (kept) typed.current = kept + typed.current;
    return typed.current.trimStart();
  }, []);
}
