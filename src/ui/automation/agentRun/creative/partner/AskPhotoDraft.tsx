import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS } from './askCopy';
import type { AskKeepControl } from './useAskKeep';

/** The canvas area the engine's result layer also uses; DOM over the photo, never part of it. */
const CANVAS_AREA_ID = 'canvas-workspace';
function useCanvasArea(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => { setHost(globalThis.document.getElementById(CANVAS_AREA_ID)); }, []);
  return host;
}

/** Compact the chrome from the canvas width, which changes independently of the window. */
export function askDraftBarLayout(width: number) {
  const fitted = width >= 640;
  return {
    fitted,
    secondary: !fitted || width >= 1000,
    truncateName: fitted && width < 960,
    shortBefore: fitted && width < 800,
    percent: !fitted || width >= 740,
    slider: fitted && width >= 700 ? 128 : 96,
  };
}

function useCanvasWidth(host: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!host) return undefined;
    const measure = () => setWidth(host.getBoundingClientRect().width);
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(host);
    return () => observer?.disconnect();
  }, [host]);
  return width;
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
  readonly strength?: ReactNode;
}

/**
 * MAGIC1 A1 — the bar over the photo while a draft is on it: what it is, Hold to See Before, Discard and Keep. Chrome,
 * not part of the photo: it sits at a fixed place in the canvas area, below the canvas's own preview chip and clear of
 * the view bar, the bell, Jobs and the Next strip (all at the bottom). Keep is `useAskKeep`'s, the panel's own.
 */
export function AskDraftBar({ name, keep, keepLabel, onDiscard, discardDisabled, holding, onHoldChange, beforeAvailable, strength = null }: AskDraftBarProps) {
  const host = useCanvasArea();
  const layout = askDraftBarLayout(useCanvasWidth(host));
  const statusId = useId();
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
  const actionFit = layout.fitted ? ' shrink-0 whitespace-nowrap' : '';
  return createPortal(<section aria-label={ASK_COPY.draftBar} data-ask-draft-bar="true"
    style={{ top: 'var(--canvas-draft-top, 48px)', ...(layout.fitted ? {
      width: 'calc(100% - 32px)', maxWidth: 960,
      '--ask-strength-slider-width': `${layout.slider}px`,
      '--ask-strength-value-display': layout.percent ? 'block' : 'none',
    } : {}) } as CSSProperties}
    className="pointer-events-auto absolute left-1/2 z-[9] flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-panel-raised py-1.5 pl-3 pr-1.5 shadow-xl">
    <div className={`grid leading-4 ${layout.fitted ? layout.truncateName ? 'min-w-0 flex-1' : 'min-w-[13rem] flex-1' : 'min-w-0 w-[13rem] shrink'}`} data-ask-name-truncated={layout.truncateName || undefined}>
      <p className="truncate text-[12px] font-medium text-primary" data-ask-draft-name="true" title={name}>{name}</p>
      <p id={statusId} className={layout.secondary || statusKind !== 'draft' || keep.pending ? 'truncate text-[11px] text-secondary' : 'sr-only'} data-ask-draft-status={statusKind}>{status}</p>
    </div>
    {/* MAGIC1 A2: the strength control sits between the name and Before, so Keep's place never moves. */}
    <div data-ask-strength-seat="true" className="flex h-11 shrink-0 items-center" style={{ width: layout.slider + 82 + (layout.percent ? 50 : 0) }}>{strength}</div>
    <button type="button" className={`${ASK_CONTROL_CLASS}${actionFit}`} aria-label={ASK_COPY.holdBefore} aria-pressed={holding} disabled={!beforeAvailable}
      onPointerDown={press} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
      onKeyDown={keyDown} onKeyUp={keyUp} onBlur={release} onContextMenu={event => event.preventDefault()}>{layout.shortBefore ? ASK_COPY.before : ASK_COPY.holdBefore}</button>
    <button type="button" className={`${ASK_CONTROL_CLASS}${actionFit}`} disabled={discardDisabled} onClick={onDiscard}>{ASK_COPY.discard}</button>
    {/* Spaced from Discard so a misplaced click cannot take its neighbour (CP1 §3). Its label never changes, so its
        place never moves; the line under the name says when it is checking or keeping. */}
    <button type="button" className={`${ASK_PRIMARY_CLASS} ml-2 min-w-20${actionFit}`} data-ask-keep="bar" data-ask-keep-checking={keep.checking ? 'true' : undefined}
      aria-describedby={keep.samePhoto ? statusId : undefined} disabled={!keep.canKeep} onClick={keep.keep}>{keepLabel}</button>
  </section>, host);
}
