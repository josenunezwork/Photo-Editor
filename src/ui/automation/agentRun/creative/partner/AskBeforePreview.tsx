import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { ResultSplitCompare } from '@/ui/canvas/overlay/ResultSplitCompare';
import type { AskBeforeImage, AskPhotoPorts } from './askPresentationTypes';

const CANVAS_AREA_ID = 'canvas-workspace';

/** Wipe the committed photo away once when its draft arrives. */
export const ASK_BEFORE_WIPE_MS = 400;
/** A view change settles before the before image is read again (the read renders the photo once). */
const BEFORE_REFRESH_DELAY_MS = 250;

export function askReducedMotion(): boolean {
  try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
}

/**
 * Keeps one current picture of the photo WITHOUT the draft (the committed document at display size), read ahead of
 * time so a landing draft can wipe from it at once and Hold to See Before has it in hand. Re-read after the photo or
 * the view changes, only while `quiet` (nothing running, no check in flight); every picture it drops is closed.
 */
export function useAskBeforeImage(capture: AskPhotoPorts['captureBefore'] | null, quiet = true): AskBeforeImage | null {
  const document = useDocumentExceptEffectPreview();
  const viewport = useEditorStore(state => state.viewport);
  const canvasSize = useEditorStore(state => state.canvasSize);
  // The held document does not change during a slider drag, so a pending read would capture the live mid-drag photo;
  // skip while a draft is open and read again when it settles (Escape restores the same document object).
  const drafting = useEditorStore(state => state.effectDraft !== null);
  const [before, setBefore] = useState<AskBeforeImage | null>(null);
  const held = useRef<AskBeforeImage | null>(null);
  useEffect(() => {
    // Never while Ask is working or a draft's check is running: the read renders the photo once, and a proof in flight
    // must see only its own frame. Measured: a read during the check withdrew the draft as unproven.
    if (!capture || !document || !quiet || drafting) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void capture(controller.signal).then(next => {
        if (!next) return;
        if (controller.signal.aborted) { next.image.close(); return; }
        held.current?.image.close();
        held.current = next;
        setBefore(next);
      }, () => undefined);
    }, BEFORE_REFRESH_DELAY_MS);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [capture, document, viewport, canvasSize, quiet, drafting]);
  useEffect(() => () => { held.current?.image.close(); held.current = null; }, []);
  useEffect(() => { if (!capture) { held.current?.image.close(); held.current = null; setBefore(null); } }, [capture]);
  return before;
}

function useCanvasArea(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => { setHost(globalThis.document.getElementById(CANVAS_AREA_ID)); }, []);
  return host;
}

/**
 * The before picture over the photo: wiping away once when a draft lands (`mode: 'wipe'`), or shown whole while the
 * person holds Before (`mode: 'hold'`). It never takes a pointer, and it draws only a picture it was handed.
 */
export function AskBeforeLayer({ before, mode, onWipeDone }: Readonly<{ before: AskBeforeImage; mode: 'wipe' | 'hold' | 'marking'; onWipeDone: () => void }>) {
  const host = useCanvasArea();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const doneRef = useRef(onWipeDone);
  doneRef.current = onWipeDone;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    // A picture closed since it was handed over (a newer read replaced it before this commit) throws on draw. A throw
    // in this effect leaves through a seat with no Close and replaces the whole editor; an empty layer shows the photo.
    try {
      const context = canvas?.getContext('2d') ?? null;
      if (canvas && context) { context.clearRect(0, 0, canvas.width, canvas.height); context.drawImage(before.image, 0, 0); }
    } catch { /* Nothing to draw: the layer stays clear over the photo. */ }
  }, [before, host]);
  useLayoutEffect(() => {
    if (mode !== 'wipe' || !host) return undefined;
    const canvas = canvasRef.current;
    if (!canvas || typeof canvas.animate !== 'function') { doneRef.current(); return undefined; }
    const animation = canvas.animate([{ clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(0 0 0 100%)' }],
      { duration: ASK_BEFORE_WIPE_MS, easing: 'ease-in-out', fill: 'forwards' });
    animation.onfinish = () => doneRef.current();
    return () => { animation.onfinish = null; animation.cancel(); };
  }, [mode, host, before]);
  if (!host) return null;
  const { left, top, width, height } = before.placement;
  return createPortal(<div aria-hidden="true" data-ask-before-layer={mode}
    className={`pointer-events-none absolute inset-0 overflow-hidden ${mode === 'marking' ? 'z-[6]' : 'z-[8]'}`}>
    <canvas ref={canvasRef} width={before.width} height={before.height} className="pointer-events-none absolute select-none"
      style={{ left, top, width, height }} />
  </div>, host);
}


/** Loaded with the first draft, then retained to prepare the next comparison while idle. */
export function AskBeforePreview({ capture, quiet, draftKey, holding, marking, splitCompare = true, onAvailable }: {
  capture: AskPhotoPorts['captureBefore'] | null;
  quiet: boolean;
  draftKey: string | null;
  holding: boolean;
  marking?: boolean;
  /** Offer the before and after divider on the photo; off where the result has another shape than the photo (a crop). */
  splitCompare?: boolean;
  onAvailable: (available: boolean) => void;
}) {
  const before = useAskBeforeImage(capture, quiet);
  const [wipeKey, setWipeKey] = useState<string | null>(null);
  const wipedKey = useRef<string | null>(null);
  const available = before !== null && before.isCurrent();
  useLayoutEffect(() => { onAvailable(available); }, [available, onAvailable]);
  useLayoutEffect(() => {
    if (!draftKey || draftKey === wipedKey.current) return;
    wipedKey.current = draftKey;
    // A late picture must not cover a draft the person has already seen.
    if (available && !askReducedMotion()) setWipeKey(draftKey);
  }, [available, draftKey]);
  useEffect(() => { if (!draftKey) setWipeKey(null); }, [draftKey]);
  // The divider keeps its place across view changes and holds, so it stays mounted for as long as a draft is on the photo.
  const compare = draftKey && splitCompare && !marking
    ? <ResultSplitCompare before={before} paused={holding || wipeKey === draftKey} /> : null;
  if (!draftKey || !before || !available || !marking && !holding && wipeKey !== draftKey) return compare;
  const mode = marking ? 'marking' : holding ? 'hold' : 'wipe';
  return <>{compare}<AskBeforeLayer key={mode === 'wipe' ? `wipe-${draftKey}` : mode} before={before}
    mode={mode} onWipeDone={() => setWipeKey(null)} /></>;
}
