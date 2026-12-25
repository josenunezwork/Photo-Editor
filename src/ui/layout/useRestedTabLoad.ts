import { useEffect, useRef } from 'react';

import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** A pointer on its way to another tab passes sooner. */
const REST_MS = 100;
/** The photo stays loaded this long after the pointer has left its tab. */
const LET_GO_MS = 8000;

type Actions = Pick<CanvasActions, 'loadDocumentTabAhead' | 'prepareAskSetPaging'> | null | undefined;

/** Loads a photo while the pointer rests on its tab, so that the click shows it at once, and gives the memory back when no click comes. */
export function useRestedTabLoad(actions: Actions) {
  const latest = useRef({ actions, overId: null as string | null, loaded: false, timer: 0 });
  latest.current.actions = actions;
  useEffect(() => { const now = latest.current; return () => window.clearTimeout(now.timer); }, []);
  const enter = (tabId: string) => {
    const now = latest.current;
    window.clearTimeout(now.timer);
    now.overId = tabId;
    now.timer = window.setTimeout(() => {
      now.loaded = true;
      void now.actions?.loadDocumentTabAhead?.(tabId, () => now.overId === tabId);
    }, REST_MS);
  };
  const leave = () => {
    const now = latest.current;
    window.clearTimeout(now.timer);
    now.overId = null;
    if (now.loaded) now.timer = window.setTimeout(() => {
      now.loaded = false;
      now.actions?.prepareAskSetPaging?.().catch(() => { /* A change of photos pages them itself. */ });
    }, LET_GO_MS);
  };
  return { enter, leave };
}
