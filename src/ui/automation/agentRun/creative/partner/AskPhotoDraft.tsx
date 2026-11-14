import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useEditorStore } from '@/state/editorStore';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS } from './askCopy';
import type { AskBeforeImage, AskPhotoPorts } from './askPresentationTypes';
import type { AskKeepControl } from './useAskKeep';
import { AskStrengthControlView, type AskStrengthControl } from './AskStrength';

/** The canvas area the engine's result layer also uses; DOM over the photo, never part of it. */
const CANVAS_AREA_ID = 'canvas-workspace';
/** MAGIC1 A1: the wipe from the photo before the draft to the draft, once per draft. */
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
  const document = useEditorStore(state => state.document);
  const viewport = useEditorStore(state => state.viewport);
  const canvasSize = useEditorStore(state => state.canvasSize);
  const [before, setBefore] = useState<AskBeforeImage | null>(null);
  const held = useRef<AskBeforeImage | null>(null);
  useEffect(() => {
    // Never while Ask is working or a draft's check is running: the read renders the photo once, and a proof in flight
    // must see only its own frame. Measured: a read during the check withdrew the draft as unproven.
    if (!capture || !document || !quiet) return undefined;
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
  }, [capture, document, viewport, canvasSize, quiet]);
  useEffect(() => () => { held.current?.image.close(); held.current = null; }, []);
  useEffect(() => { if (!capture) { held.current?.image.close(); held.current = null; setBefore(null); } }, [capture]);
  return before;
}

function useCanvasArea(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => { setHost(globalThis.document.getElementById(CANVAS_AREA_ID)); }, []);
  return host;
}

/** The bar's own top (Tailwind `top-12`) when nothing sits above it but the canvas's preview chip. */
export const ASK_DRAFT_BAR_TOP_PX = 48;
/** Space kept between the editor's toast stack and the bar seated under it. */
const TOAST_GAP_PX = 8;

/**
 * MAGIC1 A2 item 7: the editor's toasts ("Opened…", "Image flattened") stack at the top centre of the same canvas area
 * the bar sits in, above it. While any is showing, the bar seats itself under the stack; it moves back when they go.
 * Reads the stack's box only (the toast component is not changed); null while no toast shows.
 */
export function useAskToastClearance(host: HTMLElement | null): number | null {
  const [clearance, setClearance] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!host || typeof MutationObserver !== 'function') return undefined;
    let stack: Element | null = null;
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure()) : null;
    function measure() {
      const next = host!.querySelector(':scope > [data-canvas-toast-stack="true"]');
      if (next !== stack) { if (stack) resize?.unobserve(stack); stack = next; if (next) resize?.observe(next); }
      const box = next?.getBoundingClientRect();
      setClearance(box && box.height > 0 ? Math.ceil(box.bottom - host!.getBoundingClientRect().top + TOAST_GAP_PX) : null);
    }
    const mutations = new MutationObserver(measure);
    mutations.observe(host, { childList: true });
    measure();
    return () => { mutations.disconnect(); resize?.disconnect(); };
  }, [host]);
  return clearance;
}

/**
 * The before picture over the photo: wiping away once when a draft lands (`mode: 'wipe'`), or shown whole while the
 * person holds Before (`mode: 'hold'`). It never takes a pointer, and it draws only a picture it was handed.
 */
export function AskBeforeLayer({ before, mode, onWipeDone }: Readonly<{ before: AskBeforeImage; mode: 'wipe' | 'hold'; onWipeDone: () => void }>) {
  const host = useCanvasArea();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const doneRef = useRef(onWipeDone);
  doneRef.current = onWipeDone;
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    let context: CanvasRenderingContext2D | null = null;
    try { context = canvas?.getContext('2d') ?? null; } catch { context = null; }
    if (canvas && context) { context.clearRect(0, 0, canvas.width, canvas.height); context.drawImage(before.image, 0, 0); }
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
  return createPortal(<div aria-hidden="true" data-ask-before-layer={mode} className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
    <canvas ref={canvasRef} width={before.width} height={before.height} className="pointer-events-none absolute select-none"
      style={{ left, top, width, height }} />
  </div>, host);
}

export interface AskDraftBarProps {
  /** The draft in plain words: the language lane's reply line once it exists, the person's own request until then. */
  readonly name: string;
  readonly keep: AskKeepControl;
  /** The panel's own label for this Keep (a partial result keeps the supported changes). */
  readonly keepLabel: string;
  readonly onDiscard: () => void;
  readonly discardDisabled: boolean;
  readonly holding: boolean;
  readonly onHoldChange: (holding: boolean) => void;
  /** Before can be shown: a current picture of the photo without the draft is in hand. */
  readonly beforeAvailable: boolean;
  /** MAGIC1 A2: strength of the newest unkept request; absent when there is none to scale. */
  readonly strength?: AskStrengthControl | null;
}

/**
 * MAGIC1 A1 — the bar over the photo while a draft is on it: what it is, Hold to See Before, Discard and Keep. Chrome,
 * not part of the photo: it sits at a fixed place in the canvas area, below the canvas's own preview chip and clear of
 * the view bar, the bell, Jobs and the Next strip (all at the bottom). Keep is `useAskKeep`'s, the panel's own.
 */
export function AskDraftBar({ name, keep, keepLabel, onDiscard, discardDisabled, holding, onHoldChange, beforeAvailable, strength = null }: AskDraftBarProps) {
  const host = useCanvasArea();
  const statusId = useId();
  const toastClearance = useAskToastClearance(host);
  const holdingRef = useRef(holding);
  holdingRef.current = holding;
  // A hold never outlives the bar.
  useEffect(() => () => { if (holdingRef.current) onHoldChange(false); }, [onHoldChange]);
  if (!host) return null;
  const release = () => { if (holdingRef.current) onHoldChange(false); };
  const press = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button > 0 || !beforeAvailable) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* A synthetic pointer has no capture; release still ends the hold. */ }
    onHoldChange(true);
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat && beforeAvailable) onHoldChange(true);
  };
  const keyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault(); release();
  };
  const status = keep.pending ? ASK_COPY.keeping : keep.checking ? ASK_COPY.checking : holding ? ASK_COPY.beforeShown
    : keep.samePhoto ? ASK_COPY.samePhoto : ASK_COPY.draftBar;
  const statusKind = keep.checking ? 'checking' : holding ? 'before' : keep.samePhoto ? 'same-photo' : 'draft';
  const top = toastClearance !== null && toastClearance > ASK_DRAFT_BAR_TOP_PX ? toastClearance : undefined;
  return createPortal(<section aria-label={ASK_COPY.draftBar} data-ask-draft-bar="true" style={top !== undefined ? { top } : undefined}
    className="pointer-events-auto absolute left-1/2 top-12 z-[9] flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-panel-raised py-1.5 pl-3 pr-1.5 shadow-xl">
    <div className={`grid min-w-0 leading-4 ${strength ? 'max-w-[13rem]' : 'max-w-[18rem]'}`}>
      <p className="truncate text-[12px] font-medium text-primary" data-ask-draft-name="true" title={name}>{name}</p>
      <p id={statusId} className="truncate text-[11px] text-secondary" data-ask-draft-status={statusKind}>{status}</p>
    </div>
    {/* MAGIC1 A2: the strength control sits between the name and Before, so Keep's place never moves. */}
    <div data-ask-strength-seat="true" className="contents">{strength ? <AskStrengthControlView control={strength} /> : null}</div>
    <button type="button" className={ASK_CONTROL_CLASS} aria-pressed={holding} disabled={!beforeAvailable}
      onPointerDown={press} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
      onKeyDown={keyDown} onKeyUp={keyUp} onBlur={release} onContextMenu={event => event.preventDefault()}>{ASK_COPY.holdBefore}</button>
    <button type="button" className={ASK_CONTROL_CLASS} disabled={discardDisabled} onClick={onDiscard}>{ASK_COPY.discard}</button>
    {/* Spaced from Discard so a misplaced click cannot take its neighbour (CP1 §3). Its label never changes, so its
        place never moves; the line under the name says when it is checking or keeping. */}
    <button type="button" className={`${ASK_PRIMARY_CLASS} ml-2 min-w-20`} data-ask-keep="bar" data-ask-keep-checking={keep.checking ? 'true' : undefined}
      aria-describedby={keep.samePhoto ? statusId : undefined} disabled={!keep.canKeep} onClick={keep.keep}>{keepLabel}</button>
  </section>, host);
}
