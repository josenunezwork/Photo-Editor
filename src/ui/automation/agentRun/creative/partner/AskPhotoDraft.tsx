import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { AskSpotlightImage } from '@/lib/automation/agent/creativePartner/askSpotlight';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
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

interface AskSpotlightPort {
  readonly frameId: string;
  readonly capture: (frameId: string, signal: AbortSignal) => Promise<AskSpotlightImage | null>;
}

/** Ask closes the open loupe with Escape before Escape can mean Discard. */
export interface AskSeamLoupeHandle {
  /** Closes the loupe; false when it was not open. */
  readonly close: () => boolean;
}

function AskSeamLoupe({ spotlight, holding, handleRef }: { spotlight: AskSpotlightPort; holding: boolean; handleRef?: Ref<AskSeamLoupeHandle> }) {
  const id = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  useImperativeHandle(handleRef, () => ({
    close: () => {
      if (!openRef.current) return false;
      openRef.current = false;
      setOpen(false);
      return true;
    },
  }), []);
  const [view, setView] = useState<'before' | 'after'>('after');
  const [result, setResult] = useState<AskSpotlightImage | null | undefined>(undefined);
  const { frameId, capture } = spotlight;
  const dpr = useEditorStore(state => state.canvasSize.dpr) || 1;
  useEffect(() => {
    if (!open || result !== undefined) return undefined;
    const abort = new AbortController();
    void capture(frameId, abort.signal).then(
      image => { if (!abort.signal.aborted) setResult(image); },
      () => { if (!abort.signal.aborted) setResult(null); },
    );
    return () => abort.abort();
  }, [capture, frameId, open, result]);

  const effectiveView = holding ? 'before' : view;
  const showBefore = effectiveView === 'before';
  return <>
    <button ref={toggleRef} type="button" data-ask-seam-loupe-toggle="true" className={`${ASK_CONTROL_CLASS} justify-self-end`}
      aria-label={ASK_COPY.seamLoupe} aria-pressed={open} aria-controls={id} title={ASK_COPY.seamLoupe}
      onClick={() => {
        if (!open && result === null) setResult(undefined);
        setOpen(!open);
      }}
      onKeyDown={event => {
        // A click leaves focus here, so Escape from the button belongs to the open loupe, never to Discard.
        if (!open || event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }}>{ASK_COPY.seamLoupeShort}</button>
    {/* `hidden` alone loses to the `grid` utility, which left the closed loupe showing; the class hides it too. */}
    <div id={id} hidden={!open} role="region" aria-label={ASK_COPY.seamLoupeRegion} data-ask-seam-loupe="true"
      className={`absolute left-3 top-full z-[12] mt-2 ${open ? 'grid' : 'hidden'} max-w-[calc(100vw-2rem)] gap-1.5 rounded-md border border-border bg-panel-raised p-2 shadow-xl`}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          setOpen(false);
          toggleRef.current?.focus();
          return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          setView(current => current === 'before' ? 'after' : 'before');
        }
      }}>
      {result ? <>
        <div className="flex items-center justify-between gap-2">
          <div role="group" aria-label={ASK_COPY.seamLoupeRegion} className="inline-flex items-center gap-1">
            <button type="button" data-ask-seam-loupe-mode="before" aria-pressed={showBefore}
              className={`focus-ring rounded px-2 py-0.5 text-[11px] leading-4 ${showBefore ? 'border border-ask bg-ask-muted font-medium text-primary' : 'border border-border bg-panel text-secondary hover:text-primary'}`}
              onClick={() => setView('before')}>{ASK_COPY.seamLoupeBeforeTab}</button>
            <button type="button" data-ask-seam-loupe-mode="after" aria-pressed={!showBefore}
              className={`focus-ring rounded px-2 py-0.5 text-[11px] leading-4 ${!showBefore ? 'border border-ask bg-ask-muted font-medium text-primary' : 'border border-border bg-panel text-secondary hover:text-primary'}`}
              onClick={() => setView('after')}>{ASK_COPY.seamLoupeAfterTab}</button>
          </div>
          <button type="button" aria-label={ASK_COPY.seamLoupeClose}
            className="focus-ring rounded px-1.5 py-0.5 text-[11px] leading-4 text-secondary hover:text-primary"
            onClick={() => { setOpen(false); toggleRef.current?.focus(); }}>×</button>
        </div>
        <img src={showBefore ? result.beforeUrl : result.afterUrl} alt={showBefore ? ASK_COPY.seamLoupeBefore : ASK_COPY.seamLoupeAfter}
          width={result.width} height={result.height} style={{ width: result.width / dpr, height: result.height / dpr, maxWidth: 'none', imageRendering: 'pixelated' }} />
      </>
        : <p aria-live="polite" className="text-xs text-secondary">{result === null ? ASK_COPY.seamLoupeEmpty : ASK_COPY.seamLoupeLoading}</p>}
    </div>
  </>;
}

export interface AskDraftComparisonControl {
  readonly active: 'local' | 'enhanced';
  readonly localLabel: string;
  readonly enhancedLabel: string;
  readonly enhancedPending?: boolean;
  readonly onSelect: (mode: 'local' | 'enhanced') => void;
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
  readonly spotlight?: AskSpotlightPort;
  /** MAGIC1 A2: strength of the newest unkept request; absent when there is none to scale. */
  readonly strength?: ReactNode;
  /** Non-disruptive Local ($0) | Enhanced ($0.04) version switch when both drafts exist for this turn. */
  readonly draftComparison?: AskDraftComparisonControl | null;
  /** Settled spend pill (for example "$0.04 of $0.50"). */
  readonly settledSpendLabel?: string | null;
  /** True ONLY after post-verifier confirms 0 pixels changed outside the locked area. */
  readonly outsidePreservedVerified?: boolean;
  /** Notifies the host while hovering or focusing Keep so background upgrades do not disrupt Keep. */
  readonly onKeepInteractionChange?: (interacting: boolean) => void;
  /** The bar itself, where Esc from an empty Ask box lands so the review keys reach it. */
  readonly barRef?: Ref<HTMLElement>;
  /** The open 1:1 loupe, which Esc closes before it can discard the draft. */
  readonly seamLoupeRef?: Ref<AskSeamLoupeHandle>;
}

/**
 * MAGIC1 A1 — the bar over the photo while a draft is on it: what it is, Hold to See Before, Discard and Keep. Chrome,
 * not part of the photo: it sits at a fixed place in the canvas area, below the canvas's own preview chip and clear of
 * the view bar, the bell, Jobs and the Next strip (all at the bottom). Keep is `useAskKeep`'s, the panel's own.
 */
export function AskDraftBar({ name, keep, keepLabel, onDiscard, discardDisabled, holding, onHoldChange, beforeAvailable, spotlight, strength = null, draftComparison = null, settledSpendLabel = null, outsidePreservedVerified = false, onKeepInteractionChange, barRef, seamLoupeRef }: AskDraftBarProps) {
  const displayName = stripDraftBarTrailingPeriod(name);
  const host = useCanvasArea();
  const showRulers = useEditorStore(state => Boolean(state.document && state.showRulers));
  const rulerInsetPx = showRulers ? VERTICAL_RULER_WIDTH_PX : 0;
  const layout = askDraftBarLayout(Math.max(0, useCanvasWidth(host) - rulerInsetPx));
  const statusId = useId();
  const hasSpotlight = spotlight !== undefined;
  const fullNameRef = useRef<HTMLParagraphElement | null>(null);
  const [nameOverflow, setNameOverflow] = useState(false);
  useLayoutEffect(() => {
    const label = fullNameRef.current;
    if (!label) return undefined;
    const name = label.nextElementSibling;
    const measure = () => {
      if (hasSpotlight && name instanceof HTMLElement && name.clientWidth > 0) {
        label.style.width = `${name.clientWidth}px`;
      } else {
        label.style.width = '';
      }
      setNameOverflow(label.scrollHeight > 32);
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(label);
    if (hasSpotlight && name) observer?.observe(name);
    return () => observer?.disconnect();
  }, [host, displayName, layout.stacked, layout.slider, layout.percent, hasSpotlight]);
  const holdingRef = useRef(holding);
  holdingRef.current = holding;
  const keepHoverRef = useRef(false);
  const keepFocusRef = useRef(false);
  const keepInteractionRef = useRef(onKeepInteractionChange);
  keepInteractionRef.current = onKeepInteractionChange;
  const reportKeepInteraction = () => {
    keepInteractionRef.current?.(keepHoverRef.current || keepFocusRef.current);
  };
  // A hold never outlives the bar.
  useEffect(() => () => {
    if (holdingRef.current) onHoldChange(false);
    if (keepHoverRef.current || keepFocusRef.current) {
      keepHoverRef.current = false;
      keepFocusRef.current = false;
      keepInteractionRef.current?.(false);
    }
  }, [onHoldChange]);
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
    className={`pointer-events-auto absolute left-1/2 z-[9] grid focus-ring -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-panel-raised py-1.5 pl-3 pr-1.5 shadow-xl ${layout.stacked ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_auto]'}`}>
    <div className={`relative grid min-w-0 items-center gap-x-2 leading-4 ${spotlight ? 'grid-cols-[minmax(0,1fr)_auto]' : ''}`} data-ask-name-truncated={nameOverflow || undefined}>
      <p ref={fullNameRef} aria-hidden="true" data-ask-full-draft-name="true"
        className="pointer-events-none invisible absolute inset-x-0 top-0 break-words text-[12px] font-medium leading-4">{displayName}</p>
      <p className="col-start-1 line-clamp-2 break-words text-[12px] font-medium text-primary" data-ask-draft-name="true" title={displayName}>
        <span aria-hidden={nameOverflow || undefined}>{askDraftBarReply(displayName, nameOverflow)}</span>
        {nameOverflow ? <span className="sr-only">{displayName}</span> : null}
      </p>
      {spotlight ? <div className="col-start-2 row-span-2 row-start-1">
        <AskSeamLoupe key={spotlight.frameId} spotlight={spotlight} holding={holding} handleRef={seamLoupeRef} />
      </div> : null}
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
      onPointerEnter={() => { keepHoverRef.current = true; reportKeepInteraction(); }}
      onPointerLeave={() => { keepHoverRef.current = false; reportKeepInteraction(); }}
      onFocus={() => { keepFocusRef.current = true; reportKeepInteraction(); }}
      onBlur={() => { keepFocusRef.current = false; reportKeepInteraction(); }}
      title={askKeyTitle(keepLabel, ASK_ARIA_KEYS.keep)} aria-keyshortcuts={ASK_ARIA_KEYS.keep}>{keepLabel}</button>
    </div>
    {(draftComparison || settledSpendLabel || outsidePreservedVerified) ? (
      <div
        data-ask-draft-meta="true"
        className="absolute left-1/2 top-full z-[10] mt-1.5 flex w-max max-w-full -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-full border border-border bg-panel-raised px-2 py-1 text-[11px] leading-4 text-primary shadow-md"
      >
        {draftComparison ? (
          <div
            role="group"
            aria-label={ASK_COPY.draftVersionGroup}
            data-ask-draft-toggle="true"
            className="inline-flex items-center rounded-full border border-border bg-panel p-0.5"
            onKeyDown={event => {
              if (event.ctrlKey || event.metaKey || event.altKey) return;
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              event.stopPropagation();
              const next = draftComparison.active === 'local' ? 'enhanced' : 'local';
              draftComparison.onSelect(next);
              event.currentTarget.querySelector<HTMLButtonElement>(`[data-ask-draft-choice="${next}"]`)?.focus();
            }}
          >
            <button
              type="button"
              data-ask-draft-choice="local"
              aria-pressed={draftComparison.active === 'local'}
              disabled={keep.pending}
              className={`focus-ring whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] leading-4 transition-colors ${draftComparison.active === 'local' ? 'bg-ask-muted font-medium text-primary' : 'text-secondary hover:text-primary'}`}
              onClick={() => draftComparison.onSelect('local')}
            >
              {draftComparison.localLabel}
            </button>
            <button
              type="button"
              data-ask-draft-choice="enhanced"
              aria-pressed={draftComparison.active === 'enhanced'}
              data-ask-enhanced-pending={draftComparison.enhancedPending ? 'true' : undefined}
              disabled={keep.pending}
              className={`focus-ring whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] leading-4 transition-colors ${draftComparison.active === 'enhanced' ? 'bg-ask-muted font-medium text-primary' : draftComparison.enhancedPending ? 'border border-ask text-primary' : 'text-secondary hover:text-primary'}`}
              onClick={() => draftComparison.onSelect('enhanced')}
            >
              {draftComparison.enhancedLabel}
            </button>
          </div>
        ) : null}
        {settledSpendLabel ? (
          <span data-ask-settled-spend="true" className="numeric whitespace-nowrap rounded-full border border-border bg-panel px-2 py-0.5 text-[11px] leading-4 text-secondary">
            {settledSpendLabel}
          </span>
        ) : null}
        {outsidePreservedVerified ? (
          <span
            data-ask-zero-outside-badge="true"
            title={PIXEL_LOCK_COPY.zeroOutsideSentence}
            className="whitespace-nowrap rounded-full border border-ask bg-ask-muted px-2 py-0.5 text-[11px] font-medium leading-4 text-primary"
          >
            {ASK_COPY.zeroOutsideBadge}
          </span>
        ) : null}
      </div>
    ) : null}
  </section>, host);
}
