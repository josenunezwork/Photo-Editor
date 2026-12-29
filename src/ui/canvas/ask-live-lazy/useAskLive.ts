import { useCallback, useEffect, useRef, useState } from 'react';

import { nextAskLive, NOTHING_LIVE, type AskLiveEvent, type AskLiveNow } from '@/lib/automation/askLive/askLiveEvents';

/** What `send` was told, for the view. Pieces of text come many times a second: they are drawn once a frame, all else at once. */
export function useAskLive(): readonly [AskLiveNow, (event: AskLiveEvent) => void] {
  const [shown, setShown] = useState(NOTHING_LIVE), nowRef = useRef(NOTHING_LIVE), frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const send = useCallback((event: AskLiveEvent) => {
    nowRef.current = nextAskLive(nowRef.current, event);
    cancelAnimationFrame(frame.current);
    if (event.kind === 'saying' && 'piece' in event) frame.current = requestAnimationFrame(() => setShown(nowRef.current));
    else setShown(nowRef.current);
  }, []);
  return [shown, send];
}

/** So short a line would only flicker. It waits for its turn; at an end nobody waits. */
const LEAST_MS = 600;
export function useSteadyLine({ beside, end, line }: AskLiveNow): { readonly line: string; readonly beside: string } {
  const [shown, setShown] = useState({ line, beside }), since = useRef(0);
  useEffect(() => {
    if (line === '') return undefined;
    const show = () => { if (line !== shown.line) since.current = performance.now(); setShown({ line, beside }); };
    const left = line === shown.line || end !== null || shown.line === '' ? 0 : LEAST_MS - (performance.now() - since.current);
    if (left <= 0) { if (line !== shown.line || beside !== shown.beside) show(); return undefined; }
    const timer = setTimeout(show, left);
    return () => clearTimeout(timer);
  }, [beside, end, line, shown]);
  return shown;
}
