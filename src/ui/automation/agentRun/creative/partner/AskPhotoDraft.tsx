import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { ZoomIn } from 'lucide-react';
import type { AskSpotlightImage } from '@/lib/automation/agent/creativePartner/askSpotlight';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { useEditorStore } from '@/state/editorStore';
import { ASK_COPY } from './askCopy';
import { AskTip } from './AskTip';
import { ASK_DRAFT_BAR_COPY, askDraftBarTightPercents, askLookLabel, askDraftPercent, askDraftState } from './askDraftBarCopy';
import { askReducedMotion } from './AskBeforePreview';
import { AskDraftBeforeGlyph, AskDraftDiscardGlyph, AskDraftKeepGlyph, AskDraftLiveDot, AskKeepReadySheen } from './AskDraftBarGlyphs';
import { askDraftBarDiscarded, askDraftBarKept, leaveAskDraftBar, markAskDraftBarDiscarded, playAskDraftStatusSwap } from './askDraftBarMotion';
import type { AskKeepControl } from './useAskKeep';
import { ASK_ARIA_KEYS, askKeyTitle } from '@/lib/shell/askKeys';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';
import { MOTION_EASE, MOTION_MS, usePresence } from '@/ui/primitives/motion';

/** The canvas area the engine's result layer also uses; DOM over the photo, never part of it. */
const CANVAS_AREA_ID = 'canvas-workspace';
function useCanvasArea(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(() =>
    typeof globalThis.document !== 'undefined' ? globalThis.document.getElementById(CANVAS_AREA_ID) : null,
  );
  useEffect(() => {
    setHost(current => current ?? globalThis.document.getElementById(CANVAS_AREA_ID));
  }, []);
  return host;
}

/** Compact the chrome from the bar's own width (at most 640 px, narrower beside the bottom-row controls). */
export function askDraftBarLayout(width: number) {
  return {
    stacked: width < 440,
    percent: width >= 560,
    lookBeside: width >= 480,
    slider: width >= 600 ? 112 : 88,
  };
}

/** The bar's own padding, border and column gap around its two columns. */
const BAR_CHROME_PX = 28;
/** About ten characters of the draft's name; with less room the name takes its own row. */
const BAR_NAME_FLOOR_PX = 72;

/** A short reply (about thirty characters) is never clipped: past this much room the name needs no row of its own. */
const BAR_NAME_SHORT_REPLY_PX = 240;

/**
 * One row leaves the name too little room: `controls` is the right-hand group, `beside` what shares the name's row.
 * `nameWidth` is the reply's own one-line width; a short reply must fit whole, a long one needs only the floor.
 */
export function askDraftBarNameSqueezed(bar: number, controls: number, beside: number, nameWidth = 0): boolean {
  const needed = Math.min(BAR_NAME_SHORT_REPLY_PX, Math.max(BAR_NAME_FLOOR_PX, nameWidth));
  return bar > 0 && controls > 0 && bar - controls - BAR_CHROME_PX - beside < needed;
}

/**
 * The bar's ghost actions and its one filled control: 28 px, 8 px radius; 44 px on a coarse pointer. Each presses in
 * with `mo-press` (0.97, 90 ms); reduced motion keeps the colour change only.
 */
const BAR_BUTTON_BASE = 'focus-ring mo-press inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded px-2.5 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11';
export const ASK_DRAFT_BAR_GHOST_CLASS = `${BAR_BUTTON_BASE} text-secondary hover:bg-hover hover:text-primary aria-pressed:bg-accent-surface aria-pressed:text-primary`;
/** Keep also lifts 1 px under the pointer, as Send does, and clips the ready sheen that crosses it. */
export const ASK_DRAFT_BAR_KEEP_CLASS = `${BAR_BUTTON_BASE} ask-focus-ring relative min-w-16 overflow-hidden bg-ask-action px-3 text-on-ask-action hover:bg-ask-action-hover motion-safe:enabled:hover:-translate-y-px`;
/** Keep's ready beat waits this long after the bar has arrived when the draft is keepable from the start. */
const KEEP_READY_AFTER_ARRIVAL_MS = 120;
/** The state marks beside the name. They pass `ask={false}`: the bar's own mark must not light the Ask box and rail as working. */
const CHECKING_ENERGY = energyView('proving');
const KEEPING_ENERGY = energyView('keeping');
/** The draft bar rises 8 px into its seat as the draft arrives. */
export const ASK_DRAFT_BAR_ARRIVE_MS = MOTION_MS.enter;

export function stripDraftBarTrailingPeriod(name: string): string {
  return name.trim().replace(/(?<!\.\.)\.$/u, '');
}

/**
 * An amount on its own ("24 px", "45 px blocks", "+6 %", "−0.5 EV", "+2.1°"). Ask names one edit as
 * "Pixelated, 45 px blocks", so the comma before an amount is inside that edit's name, not between edits.
 */
const DRAFT_BAR_AMOUNT = /^[+−-]?\d+(?:\.\d+)?\s*(?:px blocks|px|%|EV|°)$/u;
/** One edit whose amount ends in a word after its unit ("Pixelated, 96 px blocks"): short of room, the word goes first. */
const DRAFT_BAR_AMOUNT_NOUN = /^(.+,\s*[+−-]?\d+(?:\.\d+)?\s*(?:px|%|EV|°))\s+[^\s,;]+$/u;

export function askDraftBarReply(name: string, overflow: boolean): string {
  const clean = stripDraftBarTrailingPeriod(name);
  if (!overflow) return clean;
  const clauses: string[] = [];
  for (const part of clean.split(/[,;]\s*/u).filter(Boolean)) {
    if (clauses.length > 0 && DRAFT_BAR_AMOUNT.test(part)) clauses[clauses.length - 1] += `, ${part}`;
    else clauses.push(part);
  }
  if (clauses.length > 1) return `${clauses[0]} ${ASK_COPY.draftMoreParts(clauses.length - 1)}`;
  // Keep the number and its unit: "Pixelated, 96 px" reads right where "Pixelated, 96 …" lost the size.
  return DRAFT_BAR_AMOUNT_NOUN.exec(clean)?.[1] ?? clean;
}

/** Past this many characters a Keep's History step takes the bar's short form; the full name is its tooltip. */
const HISTORY_NAME_MAX = 40;

/** A Keep's History label and its full form, from the bar's name for the draft it keeps. */
export function askKeepHistoryName(name: string): Readonly<{ label: string; full: string }> {
  const clean = stripDraftBarTrailingPeriod(name);
  return { label: ASK_DRAFT_BAR_COPY.historyLabel(clean.length > HISTORY_NAME_MAX ? askDraftBarReply(clean, true) : clean),
    full: ASK_DRAFT_BAR_COPY.historyLabel(clean) };
}

/**
 * The draft's name as the bar shows it once settled: one whole-photo slider by its value ("Warmer +33%"), anything else
 * by Ask's words with tight per-cents. The kept line and History take it too, so one Keep has one name.
 */
export function askDraftBarName(name: string, graph: CreativeAssignmentGraphV1 | null | undefined): string {
  const state = askDraftState(graph, name);
  return state ? ASK_DRAFT_BAR_COPY.stateName(state.label, askDraftPercent(state.percent))
    : askDraftBarTightPercents(stripDraftBarTrailingPeriod(name));
}

/** A new value for the same named change counts to its place ("Warmer +26%" to "+33%") rather than jumping. */
const STATE_TWEEN_MS = 360;

function useTweenedPercent(label: string | null, percent: number | null): number | null {
  const [shown, setShown] = useState(percent);
  const previous = useRef<{ label: string | null; percent: number | null }>({ label, percent });
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = { label, percent };
    if (percent === null || label === null || from.label !== label || from.percent === null || from.percent === percent || askReducedMotion()) {
      setShown(percent);
      return undefined;
    }
    const start = performance.now();
    const origin = shownRef.current ?? from.percent;
    let frame = requestAnimationFrame(function step(now) {
      const progress = Math.min(1, (now - start) / STATE_TWEEN_MS);
      const eased = 1 - (1 - progress) ** 3;
      setShown(Math.round(origin + (percent - origin) * eased));
      if (progress < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [label, percent]);
  return percent === null ? null : shown ?? percent;
}

function useElementWidth(host: HTMLElement | null): number {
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
  const presence = usePresence(open, MOTION_MS.exit);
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
    <AskTip content={ASK_COPY.seamLoupeTip}><button ref={toggleRef} type="button" data-ask-seam-loupe-toggle="true" className={ASK_DRAFT_BAR_GHOST_CLASS}
      aria-label={ASK_COPY.seamLoupe} aria-pressed={open} aria-controls={id}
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
      }}><ZoomIn size={14} aria-hidden="true" /></button></AskTip>
    {/* `hidden` alone loses to the `grid` utility, which left the closed loupe showing; the class hides it too. */}
    <div id={id} hidden={!presence.mounted} role="region" aria-label={ASK_COPY.seamLoupeRegion} data-ask-seam-loupe="true"
      aria-hidden={presence.leaving || undefined}
      className={`absolute bottom-full left-3 z-[12] mb-2 origin-bottom-left ${open ? 'grid animate-pop-in' : presence.leaving ? 'pointer-events-none grid animate-pop-out' : 'hidden'} max-w-[calc(100vw-2rem)] gap-1.5 rounded border border-border bg-panel-raised p-2 shadow-xl`}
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
  /** The draft on the photo; when it is one named slider the bar names it by its value ("Warmer +33%") instead. */
  readonly graph?: CreativeAssignmentGraphV1 | null;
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
  /** The look that strength scales, when the bar's own name is about a later request (`view.strength.earlierLook`). */
  readonly strengthLook?: string | null;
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
 * MAGIC1 A1 — the bar over the photo while a draft is on it: what it is, its strength, Before (press and hold),
 * Discard and Keep. Chrome, not part of the photo: it floats in the canvas's bottom-centre seat, which
 * `useCanvasFitInsets` places beside or just above the view bar and the bell and reserves only when the bar would
 * otherwise cover the fitted photo. Keep is `useAskKeep`'s, the panel's own, and the bar's only filled control.
 */
export function AskDraftBar({ name, graph = null, keep, keepLabel, onDiscard, discardDisabled, holding, onHoldChange, beforeAvailable, spotlight, strength = null, strengthLook = null, draftComparison = null, settledSpendLabel = null, outsidePreservedVerified = false, onKeepInteractionChange, barRef, seamLoupeRef }: AskDraftBarProps) {
  const state = askDraftState(graph, name);
  const statePercent = useTweenedPercent(state?.label ?? null, state?.percent ?? null);
  const displayName = state && statePercent !== null ? ASK_DRAFT_BAR_COPY.stateName(state.label, askDraftPercent(statePercent))
    : askDraftBarTightPercents(stripDraftBarTrailingPeriod(name));
  const host = useCanvasArea();
  const [section, setSection] = useState<HTMLElement | null>(null);
  const barRefLatest = useRef(barRef);
  barRefLatest.current = barRef;
  const sectionRef = useCallback((node: HTMLElement | null) => {
    setSection(node);
    const ref = barRefLatest.current;
    if (typeof ref === 'function') ref(node);
    else if (ref) (ref as MutableRefObject<HTMLElement | null>).current = node;
  }, []);
  const barWidth = useElementWidth(section);
  const widthLayout = askDraftBarLayout(barWidth);
  // From the bar's width alone, never from the controls' own, so dropping the two words cannot chase the layout.
  const glyphOnly = barWidth > 0 && widthLayout.stacked;
  const [controls, setControls] = useState<HTMLElement | null>(null);
  const [nameSqueezed, setNameSqueezed] = useState(false);
  const settling = useRef(false);
  settling.current = keep.pending || holding;
  const look = strength && strengthLook ? askLookLabel(strengthLook) : null;
  // The look's name beside the slider takes its room from the slider, so it seldom costs the draft's name its row.
  const layout = { ...widthLayout, stacked: nameSqueezed || widthLayout.stacked, slider: look ? 88 : widthLayout.slider };
  const statusId = useId();
  const visibleNameRef = useRef<HTMLParagraphElement | null>(null);
  const fullNameRef = useRef<HTMLSpanElement | null>(null);
  const [nameOverflow, setNameOverflow] = useState(false);
  useLayoutEffect(() => {
    const full = fullNameRef.current;
    const visible = visibleNameRef.current;
    if (!full || !visible) return undefined;
    // One line: the full reply, unwrapped, against the room the visible name has.
    const measure = () => setNameOverflow(visible.clientWidth > 0 && full.scrollWidth > visible.clientWidth);
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(visible);
    observer?.observe(full);
    return () => observer?.disconnect();
  }, [host, section, displayName, layout.stacked, layout.slider, layout.percent]);
  // A long Keep label (a partial draft keeps "the supported changes") or the 1:1 loupe can leave a one-row bar no room
  // for the draft's name, which then read as a single letter. The room is worked out from the fixed-size parts, which
  // do not change when the bar stacks (the stacked controls keep their own width), so the layouts cannot chase each other.
  useLayoutEffect(() => {
    const visible = visibleNameRef.current;
    if (!section || !controls || !visible) return undefined;
    const measure = () => {
      // A Keep settling, or Before held, changes what the bar says for a moment. Restacking for that made the bar
      // taller and re-zoomed the photo as it was being kept or compared; the bar holds the rows it had.
      if (settling.current) return;
      let beside = 0;
      for (const child of Array.from(visible.parentElement?.children ?? [])) if (child !== visible) beside += (child as HTMLElement).offsetWidth + 8;
      setNameSqueezed(askDraftBarNameSqueezed(section.getBoundingClientRect().width, controls.offsetWidth, beside, fullNameRef.current?.scrollWidth ?? 0));
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(section);
    observer?.observe(controls);
    return () => observer?.disconnect();
  }, [section, controls, keepLabel, spotlight, displayName, widthLayout.slider, widthLayout.percent]);
  // The bar rises 8 px into its seat as the draft arrives; reduced motion shows it in place.
  useLayoutEffect(() => {
    if (!section || typeof section.animate !== 'function' || askReducedMotion()) return undefined;
    const animation = section.animate([{ opacity: 0, translate: '0 8px' }, { opacity: 1, translate: '0 0' }],
      { duration: ASK_DRAFT_BAR_ARRIVE_MS, easing: MOTION_EASE.out });
    return () => animation.cancel();
  }, [section]);
  // The bar leaves the way it came, on an inert copy: Keep and Discard have already run, and the real bar is gone in
  // this frame. Kept means the last Keep this bar saw was in flight; any other way out but Discard plays nothing.
  const kept = useRef(false);
  kept.current = askDraftBarKept(kept.current, keep);
  useLayoutEffect(() => {
    if (!section) return undefined;
    return () => {
      if (kept.current) leaveAskDraftBar(section, 'kept');
      else if (askDraftBarDiscarded(section)) leaveAskDraftBar(section, 'discarded');
    };
  }, [section]);
  // Keep's ready beat: once when this draft's check finishes with Keep available, and once after the bar has arrived
  // when it was keepable from the start. Presentation only: it counts up a number the glyph and the sheen read, and
  // nothing about Keep waits on it. The draft is known here by its name; a re-check of the same name stays quiet.
  const [readyBeat, setReadyBeat] = useState(0);
  const beatArmed = useRef<'arrival' | 'check' | null>('arrival');
  const beatName = useRef<string | null>(null);
  useEffect(() => {
    if (keep.checking) { beatArmed.current = 'check'; return undefined; }
    if (beatArmed.current === null || !keep.canKeep || askReducedMotion()) return undefined;
    if (beatName.current === name) { beatArmed.current = null; return undefined; }
    const play = () => { beatArmed.current = null; beatName.current = name; setReadyBeat(count => count + 1); };
    if (beatArmed.current === 'check') { play(); return undefined; }
    // Cut short (Before held, the bar leaving), the wait stays armed and starts again when Keep is next available.
    const timer = setTimeout(play, ASK_DRAFT_BAR_ARRIVE_MS + KEEP_READY_AFTER_ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [keep.checking, keep.canKeep, name]);
  // The status line (mark and word) fades in when the bar's state changes, so checking to keeping no longer blinks.
  const statusLineRef = useRef<HTMLParagraphElement>(null);
  const statusKindRef = useRef<string | null>(null);
  const statusKindShown = useRef<string | null>(null);
  const statusSwap = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const previous = statusKindShown.current;
    statusKindShown.current = statusKindRef.current;
    if (previous === null || previous === statusKindRef.current) return;
    statusSwap.current?.cancel();
    statusSwap.current = playAskDraftStatusSwap(statusLineRef.current);
  });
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
  // A Keep in flight holds the draft's frame on the canvas and replaces the photo when it lands, so a Before shown then
  // would compare against a photo that is about to change; Before waits for the Keep to settle.
  const beforeShowable = beforeAvailable && !keep.pending;
  const release = () => { if (holdingRef.current) onHoldChange(false); };
  const press = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button > 0 || !beforeShowable) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* A synthetic pointer has no capture; release still ends the hold. */ }
    onHoldChange(true);
  };
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat && beforeShowable) onHoldChange(true);
  };
  const keyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault(); release();
  };
  const status = keep.pending ? ASK_DRAFT_BAR_COPY.keeping : keep.checking ? ASK_COPY.checking : holding ? ASK_COPY.beforeShown
    : keep.samePhoto ? ASK_COPY.samePhoto : keep.unchecked ? ASK_DRAFT_BAR_COPY.unchecked : keep.failure ? ASK_DRAFT_BAR_COPY.keepFailed : ASK_DRAFT_BAR_COPY.draft;
  // A refused Keep is said where it was pressed, in place of the plain "Draft" it would otherwise fall back to.
  const statusKind = keep.pending ? 'keeping' : keep.checking ? 'checking' : holding ? 'before' : keep.samePhoto ? 'same-photo'
    : keep.unchecked ? 'unchecked' : keep.failure ? 'keep-failed' : 'draft';
  statusKindRef.current = statusKind;
  const strengthWidth = layout.slider + 56 + (layout.percent ? 40 : 0);
  // Ask's own chrome over the photo, so the editor's keymap leaves its keys to Ask (H is not the Hand tool here).
  return createPortal(<section ref={sectionRef} tabIndex={-1} aria-label={ASK_COPY.draftBar} data-ask-draft-bar="true" data-automation-workspace-host="true"
    style={{ bottom: 'var(--canvas-draft-bottom, 12px)', left: 'var(--canvas-draft-x, 50%)',
      width: 'var(--canvas-draft-width, calc(100% - 24px))', maxWidth: 640,
      '--ask-strength-slider-width': `${layout.slider}px`,
      '--ask-strength-value-display': layout.percent ? 'block' : 'none',
    } as CSSProperties}
    className={`group/askbar pointer-events-auto absolute z-[9] grid min-h-10 focus-ring -translate-x-1/2 items-center gap-x-2 gap-y-1 rounded-floating border border-border floating-material py-1.5 pl-3 pr-1.5 shadow-xl shadow-black/30 ${layout.stacked ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_auto]'}`}>
    <div className="flex min-w-0 items-center gap-2" data-ask-name-truncated={nameOverflow || undefined}>
      <p ref={visibleNameRef} className="relative min-w-0 truncate text-[12px] font-medium leading-4 text-primary" data-ask-draft-name="true" title={displayName}>
        <span ref={fullNameRef} aria-hidden="true" data-ask-full-draft-name="true"
          className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap">{displayName}</span>
        <span aria-hidden={nameOverflow || undefined}>{askDraftBarReply(displayName, nameOverflow)}</span>
        {nameOverflow ? <span className="sr-only">{displayName}</span> : null}
      </p>
      <p ref={statusLineRef} id={statusId} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] leading-4 text-secondary" data-ask-draft-status={statusKind}>
        {statusKind === 'draft' ? <AskDraftLiveDot /> : statusKind === 'checking' ? <EnergyMark view={CHECKING_ENERGY} ask={false} />
          : statusKind === 'keeping' ? <EnergyMark view={KEEPING_ENERGY} ask={false} /> : null}{status}</p>
      {/* The look's name has only the room left over: any shrinking shared with the draft's name, even a fraction of a pixel, cuts that short. */}
      {look && !layout.lookBeside ? <p aria-hidden="true" data-ask-strength-look="true" title={ASK_COPY.strengthOf(look)}
        className="min-w-0 flex-1 truncate text-[11px] leading-4 text-secondary">{ASK_COPY.strengthOf(look)}</p> : null}
      {/* While a Keep settles there is nothing to inspect at 1:1; its room goes to the draft's name. */}
      {spotlight && !keep.pending ? <div className="ml-auto shrink-0">
        <AskSeamLoupe key={spotlight.frameId} spotlight={spotlight} holding={holding} handleRef={seamLoupeRef} />
      </div> : null}
    </div>
    <div ref={setControls} className={`flex shrink-0 items-center gap-1 ${layout.stacked ? 'justify-end justify-self-end' : ''}`} data-ask-draft-controls="true">
    {look && layout.lookBeside ? <span aria-hidden="true" data-ask-strength-look="true" title={ASK_COPY.strengthOf(look)}
      className="max-w-24 shrink-0 truncate text-[11px] leading-4 text-secondary">{look}</span> : null}
    <div data-ask-strength-seat="true" className="mr-1 flex h-7 shrink-0 items-center" style={{ width: strengthWidth }}>{strength}</div>
    <AskTip content={askKeyTitle(ASK_COPY.holdBefore, ASK_ARIA_KEYS.before)}><button type="button" className={ASK_DRAFT_BAR_GHOST_CLASS} aria-label={ASK_COPY.holdBefore} aria-pressed={holding} disabled={!beforeShowable}
      aria-keyshortcuts={ASK_ARIA_KEYS.before}
      onPointerDown={press} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
      onKeyDown={keyDown} onKeyUp={keyUp} onBlur={release} onContextMenu={event => event.preventDefault()}><AskDraftBeforeGlyph holding={holding} /><span className={glyphOnly ? 'sr-only' : undefined}>{ASK_COPY.before}</span></button></AskTip>
    <AskTip content={askKeyTitle(ASK_COPY.discard, 'Esc')}><button type="button" className={ASK_DRAFT_BAR_GHOST_CLASS} disabled={discardDisabled} onClick={() => { markAskDraftBarDiscarded(section); onDiscard(); }}
      aria-keyshortcuts={ASK_ARIA_KEYS.discard}><AskDraftDiscardGlyph /><span className={glyphOnly ? 'sr-only' : undefined}>{ASK_COPY.discard}</span></button></AskTip>
    {/* Spaced from Discard so a misplaced click cannot take its neighbour (CP1 §3). Its label never changes, so its
        place never moves; the line beside the name says when it is checking or keeping. */}
    {/* A draft that left the photo as it was ("Undo that", strength at 0 %) has nothing to keep. Keep is then not shown,
        rather than sitting disabled, and the line beside the name says why; it keeps its seat so the bar does not reflow
        as the strength slider passes through 0. */}
    <AskTip content={askKeyTitle(keepLabel, ASK_ARIA_KEYS.keep)}><button type="button" className={`${ASK_DRAFT_BAR_KEEP_CLASS} ml-1.5`} data-ask-keep="bar" data-ask-keep-checking={keep.checking ? 'true' : undefined}
      data-ask-keep-ready-beat={readyBeat > 0 ? readyBeat : undefined}
      disabled={!keep.canKeep} onClick={keep.keep} style={keep.samePhoto ? { visibility: 'hidden' } : undefined}
      onPointerEnter={() => { keepHoverRef.current = true; reportKeepInteraction(); }}
      onPointerLeave={() => { keepHoverRef.current = false; reportKeepInteraction(); }}
      onFocus={() => { keepFocusRef.current = true; reportKeepInteraction(); }}
      onBlur={() => { keepFocusRef.current = false; reportKeepInteraction(); }}
      aria-keyshortcuts={ASK_ARIA_KEYS.keep}><AskKeepReadySheen beat={readyBeat} /><AskDraftKeepGlyph beat={readyBeat} />{keepLabel}</button></AskTip>
    </div>
    {/* The review keys work from the bar, not from the Ask box (K there is a letter). Said while the keyboard is on the
        bar, which is where Esc from the box lands; it floats over the bar so the bar, and the photo's fit, keep their size. */}
    <p aria-hidden="true" data-ask-draft-keys="true" className="pointer-events-none invisible absolute bottom-full left-3 z-[10] mb-1.5 flex translate-y-0.5 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-panel-raised px-2 py-1 text-[11px] leading-4 text-secondary opacity-0 shadow-md [transition:opacity_var(--mo-swap)_var(--ease-out),transform_var(--mo-swap)_var(--ease-out),visibility_var(--mo-swap)] group-focus-within/askbar:visible group-focus-within/askbar:translate-y-0 group-focus-within/askbar:opacity-100">
      {keep.samePhoto ? null : <><kbd className="font-sans text-primary">{ASK_ARIA_KEYS.keep}</kbd> {ASK_COPY.keep}<span aria-hidden="true">·</span></>}
      <kbd className="font-sans text-primary">{ASK_COPY.draftKeysEscape}</kbd> {ASK_COPY.discard}<span aria-hidden="true">·</span>
      {ASK_COPY.draftKeysHold} <kbd className="font-sans text-primary">{ASK_ARIA_KEYS.before}</kbd> {ASK_COPY.before}
    </p>
    {(draftComparison || settledSpendLabel || outsidePreservedVerified) ? (
      <div
        data-ask-draft-meta="true"
        className="absolute bottom-full left-1/2 z-[10] mb-1.5 flex w-max max-w-full -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-full border border-border bg-panel-raised px-2 py-1 text-[11px] leading-4 text-primary shadow-md"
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
