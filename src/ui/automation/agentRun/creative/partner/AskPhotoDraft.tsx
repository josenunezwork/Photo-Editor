import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useEditorStore } from '@/state/editorStore';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS } from './askCopy';
import type { AskKeepControl } from './useAskKeep';
import { ASK_ARIA_KEYS, askKeyTitle } from '@/lib/shell/askKeys';

/** The canvas area the engine's result layer also uses; DOM over the photo, never part of it. */
const CANVAS_AREA_ID = 'canvas-workspace';
/** Matches `RulerOverlay`'s `w-7` vertical strip so the centered draft bar clears the left ruler. */
const VERTICAL_RULER_WIDTH_PX = 28;
function useCanvasArea(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(() =>
    typeof globalThis.document !== 'undefined' ? globalThis.document.getElementById(CANVAS_AREA_ID) : null,
  );
  useEffect(() => {
    setHost(current => current ?? globalThis.document.getElementById(CANVAS_AREA_ID));
  }, []);
  return host;
}

/** Compact the chrome from the canvas width, which changes independently of the window. */
export function askDraftBarLayout(width: number) {
  return {
    stacked: width < 760,
    shortBefore: width < 800,
    percent: width >= 740,
    slider: width >= 700 ? 128 : 96,
  };
}

export function stripDraftBarTrailingPeriod(name: string): string {
  return name.trim().replace(/(?<!\.\.)\.$/u, '');
}

export function askDraftBarReply(name: string, overflow: boolean): string {
  const clean = stripDraftBarTrailingPeriod(name);
  if (!overflow) return clean;
  const clauses = clean.split(/[,;]\s*/u).filter(Boolean);
  return clauses.length > 1 ? `${clauses[0]} ${ASK_COPY.draftMoreParts(clauses.length - 1)}` : clean;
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
  /** The bar itself, where Esc from an empty Ask box lands so the review keys reach it. */
  readonly barRef?: Ref<HTMLElement>;
}

/**
 * MAGIC1 A1 — the bar over the photo while a draft is on it: what it is, Hold to See Before, Discard and Keep. Chrome,
 * not part of the photo: it sits at a fixed place in the canvas area, below the canvas's own preview chip and clear of
 * the view bar, the bell, Jobs and the Next strip (all at the bottom). Keep is `useAskKeep`'s, the panel's own.
 */
export function AskDraftBar({ name, keep, keepLabel, onDiscard, discardDisabled, holding, onHoldChange, beforeAvailable, strength = null, barRef }: AskDraftBarProps) {
  const displayName = stripDraftBarTrailingPeriod(name);
  const host = useCanvasArea();
  const showRulers = useEditorStore(state => Boolean(state.document && state.showRulers));
  const rulerInsetPx = showRulers ? VERTICAL_RULER_WIDTH_PX : 0;
  const layout = askDraftBarLayout(Math.max(0, useCanvasWidth(host) - rulerInsetPx));
  const statusId = useId();
  const fullNameRef = useRef<HTMLParagraphElement | null>(null);
  const [nameOverflow, setNameOverflow] = useState(false);
  useLayoutEffect(() => {
    const label = fullNameRef.current;
    if (!label) return undefined;
    const measure = () => setNameOverflow(label.scrollHeight > 32);
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(label);
    return () => observer?.disconnect();
  }, [host, displayName, layout.stacked, layout.slider, layout.percent]);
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
  const actionFit = ' shrink-0 whitespace-nowrap';
  // Ask's own chrome over the photo, so the editor's keymap leaves its keys to Ask (H is not the Hand tool here).
  return createPortal(<section ref={barRef} tabIndex={-1} aria-label={ASK_COPY.draftBar} data-ask-draft-bar="true" data-automation-workspace-host="true"
    style={{ top: 'var(--canvas-draft-top, 48px)',
      ...(rulerInsetPx > 0 ? { left: `calc(50% + ${rulerInsetPx / 2}px)` } : {}),
      width: `calc(100% - ${32 + rulerInsetPx}px)`, maxWidth: 960,
      '--ask-strength-slider-width': `${layout.slider}px`,
      '--ask-strength-value-display': layout.percent ? 'block' : 'none',
    } as CSSProperties}
    className={`pointer-events-auto absolute left-1/2 z-[9] grid outline-none -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-panel-raised py-1.5 pl-3 pr-1.5 shadow-xl ${layout.stacked ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_auto]'}`}>
    <div className="relative grid min-w-0 leading-4" data-ask-name-truncated={nameOverflow || undefined}>
      <p ref={fullNameRef} aria-hidden="true" data-ask-full-draft-name="true"
        className="pointer-events-none invisible absolute inset-x-0 top-0 break-words text-[12px] font-medium leading-4">{displayName}</p>
      <p className="line-clamp-2 break-words text-[12px] font-medium text-primary" data-ask-draft-name="true" title={displayName}>
        <span aria-hidden={nameOverflow || undefined}>{askDraftBarReply(displayName, nameOverflow)}</span>
        {nameOverflow ? <span className="sr-only">{displayName}</span> : null}
      </p>
      <p id={statusId} className={statusKind === 'draft' && !keep.pending ? 'w-fit rounded border border-ask bg-ask-muted px-1 text-[11px] text-primary' : 'truncate text-[11px] text-secondary'} data-ask-draft-status={statusKind}>{status}</p>
    </div>
    <div className="flex shrink-0 items-center gap-2" data-ask-draft-controls="true">
    <div data-ask-strength-seat="true" className="flex h-11 shrink-0 items-center" style={{ width: layout.slider + 82 + (layout.percent ? 50 : 0) }}>{strength}</div>
    <button type="button" className={`${ASK_CONTROL_CLASS}${actionFit}`} aria-label={ASK_COPY.holdBefore} aria-pressed={holding} disabled={!beforeAvailable}
      title={askKeyTitle(ASK_COPY.holdBefore, ASK_ARIA_KEYS.before)} aria-keyshortcuts={ASK_ARIA_KEYS.before}
      onPointerDown={press} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
      onKeyDown={keyDown} onKeyUp={keyUp} onBlur={release} onContextMenu={event => event.preventDefault()}>{layout.shortBefore ? ASK_COPY.before : ASK_COPY.holdBefore}</button>
    <button type="button" className={`${ASK_CONTROL_CLASS}${actionFit}`} disabled={discardDisabled} onClick={onDiscard}
      title={askKeyTitle(ASK_COPY.discard, 'Esc')} aria-keyshortcuts={ASK_ARIA_KEYS.discard}>{ASK_COPY.discard}</button>
    {/* Spaced from Discard so a misplaced click cannot take its neighbour (CP1 §3). Its label never changes, so its
        place never moves; the line under the name says when it is checking or keeping. */}
    <button type="button" className={`${ASK_PRIMARY_CLASS} ml-2 min-w-20${actionFit}`} data-ask-keep="bar" data-ask-keep-checking={keep.checking ? 'true' : undefined}
      aria-describedby={keep.samePhoto ? statusId : undefined} disabled={!keep.canKeep} onClick={keep.keep}
      title={askKeyTitle(keepLabel, ASK_ARIA_KEYS.keep)} aria-keyshortcuts={ASK_ARIA_KEYS.keep}>{keepLabel}</button>
    </div>
  </section>, host);
}
