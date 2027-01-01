import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

import type { AskFaceDoubt, AskFaceEvent, AskLook, AskRoadRun } from '@/lib/automation/askFace/askFace';
import type { AskLiveBox } from '@/lib/automation/askLive/askLiveEvents';
import { useEditorStore } from '@/state/editorStore';

import { changedPlace, closeView } from './changedPlace';
import { lookAtPhoto } from './draftLook';

/** As long as it takes (askFace.css), and a little. */
const PASSES_MS = 800;
const MOST_EDGE = 2048, COMPARES = 256, CLOSE = 1600;

/** As large as the photo is drawn on this screen. */
function shownEdge(): number {
  const { document, viewport } = useEditorStore.getState();
  return document ? Math.min(MOST_EDGE, Math.max(64, Math.round(Math.max(document.width, document.height) * viewport.zoom * (window.devicePixelRatio || 1)))) : 64;
}
const isStill = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/**
 * How a result comes to the photo: what was seen there passes into it once, and a small change is lit for a moment. `hear` takes the road's events on their way to the card.
 */
export function useArrival(run: RefObject<AskRoadRun | null>, send: (event: AskFaceEvent) => void, /** What stands over the photo right now is a step of the work. */ hasStep: boolean, /** The first one that is still open. */ doubt: AskFaceDoubt | null) {
  const [arrives, setArrives] = useState<AskLook | 'step' | null>(null), [glow, setGlow] = useState<AskLiveBox | null>(null), [view, setView] = useState<AskFaceDoubt | null>(null);
  const lies = useRef(false), step = useRef(hasStep), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { step.current = hasStep; });
  useEffect(() => () => clearTimeout(timer.current), []);
  const settle = useCallback(() => { clearTimeout(timer.current); lies.current = false; setArrives(null); setGlow(null); }, []);
  const hear = useCallback((event: AskFaceEvent): void => {
    if (event.kind === 'started') settle();
    if (event.kind !== 'did' || lies.current || event.keeps?.includes(null) !== true) { send(event); return; }
    lies.current = true;
    const from = isStill() ? null : step.current ? 'step' as const : lookAtPhoto(shownEdge());
    // In the same turn in which the result was laid: no frame shows it before the old picture stands over it.
    flushSync(() => { setArrives(from); send(event); });
    timer.current = setTimeout(() => {
      setArrives(null);
      const { document } = useEditorStore.getState(), before = document && lookAtPhoto(COMPARES), after = before && run.current?.look?.(COMPARES);
      if (document && before && after) setGlow(changedPlace(before, after, document));
    }, from === null ? 0 : PASSES_MS);
  }, [run, send, settle]);
  useEffect(() => {
    const photo = useEditorStore.getState().document;
    if (!doubt?.box || doubt.picture || !photo) { setView(null); return; }
    const seen = run.current?.look?.(Math.min(CLOSE, Math.max(photo.width, photo.height))), { box } = doubt;
    if (!seen) { setView(null); return; }
    const at = closeView(seen, box, photo), whole = new ImageData(new Uint8ClampedArray(seen.data), seen.width, seen.height);
    setView({ ...doubt, picture: () => createImageBitmap(whole, at.x, at.y, at.width, at.height) });
  }, [doubt, run]);
  return { arrives, glow, hear, settle, /** The doubt with a close view of its place, where the road gave none. */ shown: view?.why === doubt?.why && view ? view : doubt };
}
