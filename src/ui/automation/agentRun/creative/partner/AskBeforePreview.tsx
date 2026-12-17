import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { ResultSplitCompare } from '@/ui/canvas/overlay/ResultSplitCompare';
import type { AskBeforeImage, AskPhotoPorts } from './askPresentationTypes';

const CANVAS_AREA_ID = 'canvas-workspace';

/** Wipe the committed photo away once when its draft arrives. */
export const ASK_BEFORE_WIPE_MS = 400;
/** Discard plays the wipe backwards, quicker: the photo slides back over the draft. */
export const ASK_DISCARD_WIPE_MS = 240;
/** Where a wipe cannot play (reduced motion, a cover that outlived its request), the picture fades instead. */
export const ASK_BEFORE_FADE_MS = 200;
/** A view change settles before the before image is read again (the read renders the photo once). */
const BEFORE_REFRESH_DELAY_MS = 250;
/** A request that has not started working by now made no draft (a question, a refusal): the cover leaves. */
const COVER_IDLE_MS = 1500;
/** The longest a cover waits for its draft; past this the request is a long one and the photo is shown again. */
const COVER_MAX_MS = 8000;
/** Discard refused or slow: the photo is shown again rather than held under a picture. */
const DISCARD_SETTLE_MS = 1000;
const WIPE_EASING = 'cubic-bezier(0.65, 0, 0.35, 1)';
const UNWIPE_EASING = 'cubic-bezier(0.2, 0, 0, 1)';

export function askReducedMotion(): boolean {
  try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { return false; }
}

/** The one Discard wipe player: the mounted before preview, while it has a picture that fits the photo. */
let discardWipePlayer: ((done: () => void) => boolean) | null = null;

/**
 * Discard through the reverse wipe when one can play: the photo slides back over the draft, and `done` (the real
 * Discard) runs once it covers. Without a picture, or with reduced motion, `done` runs at once.
 */
export function playAskDiscardWipe(done: () => void): void {
  if (!discardWipePlayer?.(done)) done();
}

/** The one cover: the mounted before preview, which covers the photo with its picture as a request is sent. */
let coverPlayer: (() => void) | null = null;

/**
 * A request is being sent: cover the photo with its before picture now, in the same event, so neither the instant
 * preview nor the draft is ever seen before the arrival wipe. Does nothing while a draft is already on the photo.
 */
export function coverAskPhotoForRequest(): void {
  coverPlayer?.();
}

/** The picture still sits exactly on the photo as it is shown now (same photo, same pan and zoom). */
function beforeFitsView(before: AskBeforeImage): boolean {
  const { viewport, document } = useEditorStore.getState();
  if (!document) return false;
  const { left, top, width, height } = before.placement;
  return left === viewport.panX && top === viewport.panY && Math.abs(width - document.width * viewport.zoom) < 0.5
    && Math.abs(height - document.height * viewport.zoom) < 0.5;
}

/**
 * Keeps one current picture of the photo WITHOUT the draft (the committed document at display size), read ahead of
 * time so a landing draft can wipe from it at once and Hold to See Before has it in hand. Re-read after the photo or
 * the view changes, only while `quiet` (nothing running, no check in flight); every picture it drops is closed.
 * A request being sent (`sent` changes) reads it at once when the one in hand is out of date (a request sent right after Keep),
 * before anything of that request has been drawn.
 */
export function useAskBeforeImage(capture: AskPhotoPorts['captureBefore'] | null, quiet = true, sent = 0): AskBeforeImage | null {
  const document = useDocumentExceptEffectPreview();
  const viewport = useEditorStore(state => state.viewport);
  const canvasSize = useEditorStore(state => state.canvasSize);
  // The held document does not change during a slider drag, so a pending read would capture the live mid-drag photo;
  // skip while a draft is open and read again when it settles (Escape restores the same document object).
  const drafting = useEditorStore(state => state.effectDraft !== null);
  const [before, setBefore] = useState<AskBeforeImage | null>(null);
  const held = useRef<AskBeforeImage | null>(null);
  const accept = useRef((next: AskBeforeImage | null, signal: AbortSignal) => {
    if (!next) return;
    if (signal.aborted) { next.image.close(); return; }
    held.current?.image.close();
    held.current = next;
    setBefore(next);
  });
  useEffect(() => {
    // Never while Ask is working or a draft's check is running: the read renders the photo once, and a proof in flight
    // must see only its own frame. Measured: a read during the check withdrew the draft as unproven.
    if (!capture || !document || !quiet || drafting) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void Promise.resolve(capture(controller.signal)).then(next => accept.current(next ?? null, controller.signal), () => undefined);
    }, BEFORE_REFRESH_DELAY_MS);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [capture, document, viewport, canvasSize, quiet, drafting]);
  // Send time: the request was just recorded and nothing of it is drawn or checked yet. The read's render runs
  // synchronously inside `capture`, so it sees the committed photo before the request's first frame.
  const lastSent = useRef(sent);
  const sendRead = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (sent === lastSent.current) return;
    lastSent.current = sent;
    if (!capture || drafting) return;
    if (held.current && held.current.isCurrent()) return;
    sendRead.current?.abort();
    const controller = new AbortController();
    sendRead.current = controller;
    void Promise.resolve(capture(controller.signal)).then(next => accept.current(next ?? null, controller.signal), () => undefined);
  }, [capture, sent, drafting]);
  useEffect(() => () => { sendRead.current?.abort(); held.current?.image.close(); held.current = null; }, []);
  useEffect(() => { if (!capture) { held.current?.image.close(); held.current = null; setBefore(null); } }, [capture]);
  return before;
}

/** Found while rendering, so a layer mounted in a layout effect covers the photo in that same frame, not the next. */
function useCanvasArea(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(() =>
    typeof globalThis.document !== 'undefined' ? globalThis.document.getElementById(CANVAS_AREA_ID) : null);
  useEffect(() => { setHost(current => current ?? globalThis.document.getElementById(CANVAS_AREA_ID)); }, []);
  return host;
}

/**
 * - `cover`: the whole picture over the photo, from the moment a request is sent until its draft lands, so the first
 *   frame of the draft is never seen before its wipe.
 * - `wipe`: the picture leaves left to right (400 ms) with a 1 px light seam at its edge.
 * - `unwipe`: Discard, the picture comes back right to left (240 ms) and stays until the draft has left the photo.
 * - `fade`: the picture fades out (200 ms) where a wipe cannot play.
 * - `hold` / `marking`: the picture shown whole while Before is held, or under the subject marking.
 */
export type AskBeforeLayerMode = 'cover' | 'wipe' | 'unwipe' | 'fade' | 'hold' | 'marking';

/**
 * Where each picture sits among the canvas layers. A request's cover and its wipes stand in for the photo pixels only
 * (z-4, under the overlay canvas at z-5), so a marked area, a selection's outline and Ask's working shimmer stay on the
 * photo through the wait. Marking sits under the subject marking; Hold shows the bare photo over everything.
 */
const LAYER_Z: Readonly<Record<AskBeforeLayerMode, string>> = Object.freeze({
  cover: 'z-[4]', wipe: 'z-[4]', unwipe: 'z-[4]', fade: 'z-[4]', marking: 'z-[6]', hold: 'z-[8]',
});

/**
 * The before picture over the photo. The wipes run on the compositor: an overflow-hidden window slides across the
 * photo while the picture inside it slides back by the same amount, so the picture stays put and only its edge moves.
 * It never takes a pointer, and it draws only a picture it was handed.
 */
export function AskBeforeLayer({ before, mode, onWipeDone }: Readonly<{ before: AskBeforeImage; mode: AskBeforeLayerMode; onWipeDone: () => void }>) {
  const host = useCanvasArea();
  const layerRef = useRef<HTMLDivElement | null>(null);
  const windowRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const seamRef = useRef<HTMLDivElement | null>(null);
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
  const width = before.placement.width;
  useLayoutEffect(() => {
    if (!host || (mode !== 'wipe' && mode !== 'unwipe' && mode !== 'fade')) return undefined;
    const layer = layerRef.current, frame = windowRef.current, canvas = canvasRef.current, seam = seamRef.current;
    if (!layer || !frame || !canvas || !seam || typeof frame.animate !== 'function') {
      // Nothing can animate here: a wipe or fade ends at once; Discard's picture stays until the draft has left.
      doneRef.current();
      return undefined;
    }
    let animations: Animation[];
    if (mode === 'fade') {
      animations = [layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ASK_BEFORE_FADE_MS, easing: 'ease-out', fill: 'forwards' })];
    } else {
      const wipe = mode === 'wipe';
      const timing: KeyframeAnimationOptions = { duration: wipe ? ASK_BEFORE_WIPE_MS : ASK_DISCARD_WIPE_MS, easing: wipe ? WIPE_EASING : UNWIPE_EASING, fill: 'forwards' };
      const away = `translateX(${String(width)}px)`, back = `translateX(${String(-width)}px)`, home = 'translateX(0px)';
      animations = [
        frame.animate(wipe ? [{ transform: home }, { transform: away }] : [{ transform: away }, { transform: home }], timing),
        canvas.animate(wipe ? [{ transform: home }, { transform: back }] : [{ transform: back }, { transform: home }], timing),
        seam.animate([{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], timing),
      ];
    }
    animations[0]!.onfinish = () => doneRef.current();
    return () => { animations[0]!.onfinish = null; for (const animation of animations) animation.cancel(); };
  }, [mode, host, width]);
  if (!host) return null;
  const { left, top, height } = before.placement;
  return createPortal(<div ref={layerRef} aria-hidden="true" data-ask-before-layer={mode}
    className={`pointer-events-none absolute inset-0 overflow-hidden ${LAYER_Z[mode]}`}>
    <div ref={windowRef} data-ask-before-window="true" className="pointer-events-none absolute overflow-hidden will-change-transform"
      style={{ left, top, width, height }}>
      <canvas ref={canvasRef} width={before.width} height={before.height} className="pointer-events-none absolute left-0 top-0 select-none will-change-transform"
        style={{ width, height }} />
      <div ref={seamRef} data-ask-before-seam="true" className="pointer-events-none absolute left-0 top-0 h-full w-px bg-white/80 opacity-0" />
    </div>
  </div>, host);
}

/** The divider's one-time peek plays on the first draft of a page session. */
let splitPeekPlayed = false;

type Episode = Readonly<{ mode: 'cover' | 'wipe' | 'unwipe' | 'fade'; key: string }>;

/** Mounted while Ask has the photo, so the first draft of a session has a picture to wipe from. */
export function AskBeforePreview({ capture, quiet, engaged = true, draftKey, holding, marking, splitCompare = true, onAvailable }: {
  capture: AskPhotoPorts['captureBefore'] | null;
  quiet: boolean;
  /**
   * The person has reached for Ask (words in the composer). Until then, or until a request or draft, no picture is
   * read: each read renders the photo once, and a session that never asks should not pay for it on every view change.
   */
  engaged?: boolean;
  draftKey: string | null;
  holding: boolean;
  marking?: boolean;
  /** Offer the before and after divider on the photo; off where the result has another shape than the photo (a crop). */
  splitCompare?: boolean;
  onAvailable: (available: boolean) => void;
}) {
  // Counts the requests sent (`coverAskPhotoForRequest`); each one reads a picture at once if the one in hand is stale.
  const [sent, setSent] = useState(0);
  const primed = useRef(false);
  if (engaged || sent > 0 || draftKey !== null) primed.current = true;
  const before = useAskBeforeImage(primed.current ? capture : null, quiet, sent);
  // Re-render on view and photo changes so a picture that no longer fits is dropped at once.
  useEditorStore(state => state.viewport);
  useEditorStore(state => state.document);
  const [episode, setEpisode] = useState<Episode | null>(null);
  const episodeRef = useRef(episode);
  episodeRef.current = episode;
  const available = before !== null && before.isCurrent();
  // A moment in flight keeps its picture while it still sits on the photo (the canvas was re-measured, nothing moved).
  const fits = available || episode !== null && before !== null && beforeFitsView(before);
  useLayoutEffect(() => { onAvailable(available); }, [available, onAvailable]);

  // Send: cover the photo with its picture before the request draws anything, while no draft is on it.
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  const sends = useRef(0);
  const cancelDiscard = useRef(() => {});
  useEffect(() => {
    const player = () => {
      sends.current += 1;
      setSent(sends.current);
      // A request sent while Discard's wipe plays (Enter on a follow-up) takes over: that Discard never runs.
      cancelDiscard.current();
      if (draftKeyRef.current !== null || askReducedMotion()) return;
      setEpisode({ mode: 'cover', key: `send-${String(sends.current)}` });
    };
    coverPlayer = player;
    return () => { if (coverPlayer === player) coverPlayer = null; };
  }, []);
  // A cover never outlives its request: it leaves when nothing started working, and in any case after COVER_MAX_MS.
  const busy = useRef(false);
  const quietRef = useRef(quiet);
  quietRef.current = quiet;
  if (!quiet) busy.current = true;
  const coverKey = episode?.mode === 'cover' ? episode.key : null;
  useEffect(() => {
    if (!coverKey) return undefined;
    busy.current = !quietRef.current;
    const fadeIfCovering = () => setEpisode(current => current?.key === coverKey && current.mode === 'cover' ? { ...current, mode: 'fade' } : current);
    const idle = window.setTimeout(() => { if (!busy.current) fadeIfCovering(); }, COVER_IDLE_MS);
    const max = window.setTimeout(fadeIfCovering, COVER_MAX_MS);
    return () => { window.clearTimeout(idle); window.clearTimeout(max); };
  }, [coverKey]);
  useEffect(() => {
    // The request finished without a draft: the photo is shown again.
    if (coverKey && busy.current && quiet && draftKey === null) setEpisode(current => current?.key === coverKey ? { ...current, mode: 'fade' } : current);
  }, [coverKey, quiet, draftKey]);

  // Arrival: a draft lands on a photo that had none. A follow-up that changes a draft already shown is not an arrival.
  const previousDraftKey = useRef<string | null>(null);
  useLayoutEffect(() => {
    const previous = previousDraftKey.current;
    previousDraftKey.current = draftKey;
    if (!draftKey || previous !== null) return;
    const current = episodeRef.current;
    const reduced = askReducedMotion();
    // A cover still waiting for its send-time picture has shown the photo all along: the draft simply appears, since a
    // wipe from a picture that arrives later would follow a draft already seen.
    if (current?.mode === 'cover') { setEpisode(available ? { mode: reduced ? 'fade' : 'wipe', key: current.key } : null); return; }
    // No cover (the request came another way, or the picture arrived late): wipe from a picture only while it still
    // fits; a late picture must not cover a draft the person has already seen for long.
    if (available && !reduced) setEpisode({ mode: 'wipe', key: `draft-${draftKey}` });
  }, [available, draftKey]);
  // Discard's picture leaves once the draft has left the photo, two frames later so the photo has repainted under it.
  const unwipeKey = episode?.mode === 'unwipe' ? episode.key : null;
  const discarded = useRef(false);
  useEffect(() => {
    if (!unwipeKey || draftKey !== null || !discarded.current) return undefined;
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setEpisode(current => current?.key === unwipeKey ? null : current)); });
    return () => cancelAnimationFrame(frame);
  }, [unwipeKey, draftKey]);
  useEffect(() => {
    if (!unwipeKey) return undefined;
    const timer = window.setTimeout(() => setEpisode(current => current?.key === unwipeKey ? { ...current, mode: 'fade' } : current), DISCARD_SETTLE_MS + ASK_DISCARD_WIPE_MS);
    return () => window.clearTimeout(timer);
  }, [unwipeKey]);

  // Discard plays backwards over the draft while a picture fits it; the real Discard runs once the photo is covered.
  const discardDone = useRef<(() => void) | null>(null);
  const canUnwipe = draftKey !== null && fits && !holding && !marking;
  useEffect(() => {
    if (!canUnwipe) return undefined;
    const player = (done: () => void) => {
      if (askReducedMotion() || typeof globalThis.HTMLElement?.prototype.animate !== 'function') return false;
      if (episodeRef.current?.mode === 'unwipe') { discardDone.current = null; done(); return true; }
      discarded.current = false;
      discardDone.current = done;
      discardStartedQuiet.current = quietRef.current;
      setEpisode({ mode: 'unwipe', key: `discard-${draftKeyRef.current ?? ''}` });
      return true;
    };
    discardWipePlayer = player;
    return () => {
      if (discardWipePlayer === player) discardWipePlayer = null;
    };
  }, [canUnwipe]);
  // Keep (its check or commit) or a new request starting while Discard's wipe plays wins: the pending Discard is
  // dropped and the picture leaves, so neither a refused Discard nor a discarded follow-up follows the Keep.
  const discardStartedQuiet = useRef(true);
  cancelDiscard.current = () => {
    if (!discardDone.current) return;
    discardDone.current = null;
    setEpisode(current => current?.mode === 'unwipe' ? null : current);
  };
  useEffect(() => {
    if (!quiet && discardStartedQuiet.current) cancelDiscard.current();
  }, [quiet]);
  // A Discard that started never gets lost: the preview leaving runs it.
  useEffect(() => () => { const done = discardDone.current; discardDone.current = null; done?.(); }, []);

  const layerDone = () => {
    const current = episodeRef.current;
    if (current?.mode === 'unwipe') {
      const done = discardDone.current;
      discardDone.current = null;
      discarded.current = true;
      done?.();
      return;
    }
    setEpisode(null);
  };
  // A picture that no longer sits on the photo is never shown (the person zoomed, or the photo changed).
  useEffect(() => {
    // Still reading the send-time picture: the cover waits for it; anything else needs a picture that fits.
    if (episode && (before === null ? episode.mode !== 'cover' : !fits)) {
      const done = discardDone.current;
      discardDone.current = null;
      done?.();
      setEpisode(null);
    }
  }, [before, episode, fits]);

  const peek = !splitPeekPlayed;
  // The divider keeps its place across view changes and holds, so it stays mounted for as long as a draft is on the photo.
  const compare = draftKey && splitCompare && !marking
    ? <ResultSplitCompare before={before} paused={holding || episode !== null} peek={peek} onPeek={() => { splitPeekPlayed = true; }} labelsWhenOpen /> : null;
  if (!before || !fits) return compare;
  if (marking || holding) {
    if (!draftKey || !available) return compare;
    const mode = marking ? 'marking' : 'hold';
    return <>{compare}<AskBeforeLayer key={mode} before={before} mode={mode} onWipeDone={layerDone} /></>;
  }
  if (!episode || episode.mode === 'cover' && !available) return compare;
  return <>{compare}<AskBeforeLayer key={episode.key} before={before} mode={episode.mode} onWipeDone={layerDone} /></>;
}
