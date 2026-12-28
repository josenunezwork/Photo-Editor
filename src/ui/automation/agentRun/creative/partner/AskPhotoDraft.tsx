import { Suspense, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { ZoomIn } from 'lucide-react';
import type { AskSpotlightImage } from '@/lib/automation/agent/creativePartner/askSpotlight';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { signedPercentText } from '@/lib/shell/copyFormat';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { useEditorStore } from '@/state/editorStore';
import { ASK_COPY } from './askCopy';
import { AskTip } from './AskTip';
import { ASK_DRAFT_BAR_COPY, askDraftBarTightPercents, askLookLabel, askDraftState } from './askDraftBarCopy';
import { askReducedMotion } from './askBeforePlayers';
import { askDraftBarDiscarded, askDraftBarKept, leaveAskDraftBar, markAskDraftBarDiscarded, type AskDraftBarSettleBox } from './askDraftBarMotion';
import { askDraftPartRemovalWords, askDraftParts } from './askDraftParts';
import type { AskRefineNotDoneChip } from './AskRefineRow';
import {
  ASK_RESULT_BAR_GHOST_CLASS, AskResultAmountContext, AskResultBar, askResultBarLayout,
  askResultBarNameSqueezed, askResultBarReply, stripResultBarTrailingPeriod, type AskResultBarPart,
  type AskResultBarStatus,
} from './AskResultBar';
import type { AskVersion } from './AskVersionsStrip';
import { ASK_VERSION_ORIGINAL_ID } from './askVersionsSelection';
import type { AskKeepControl } from './useAskKeep';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { energyView } from '@/ui/primitives/energy';
import { ASK_BARE_CROSS_PATH } from '@/ui/primitives/askGlyphs';
import { MOTION_EASE, MOTION_MS, usePresence } from '@/ui/primitives/motion';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';

// The rows above the bar and the pill that takes its seat draw only around a judged draft, so they load as
// agent-ask-surfaces, preloaded when Ask opens (preloadAskDraftSurfaces) and there before the first draft. The bar
// itself, with Keep, stays in Ask's own chunk: Keep must work whatever happens to the network after Ask opened.
const AskVersionsStrip = retryableSurface(async () => ({ default: (await import('./AskVersionsStrip')).AskVersionsStrip }), 'Versions', 'inline');
const AskRefineRow = retryableSurface(async () => ({ default: (await import('./AskRefineRow')).AskRefineRow }), 'Refine', 'inline');
const AskKeptPill = retryableSurface(async () => ({ default: (await import('./AskKeptPill')).AskKeptPill }), 'Kept', 'inline');

/** Fetches the draft's on-demand rows ahead of the first draft; Ask calls it once it has painted. */
export function preloadAskDraftSurfaces(): Promise<void> {
  return Promise.all([AskVersionsStrip, AskRefineRow, AskKeptPill].map(surface => surface.preload())).then(() => undefined);
}

/** The shared bar's layout rules and classes under the names this file has always exported them by. */
export const askDraftBarLayout = askResultBarLayout;
export const askDraftBarNameSqueezed = askResultBarNameSqueezed;
export const askDraftBarReply = askResultBarReply;
export const stripDraftBarTrailingPeriod = stripResultBarTrailingPeriod;
export const ASK_DRAFT_BAR_GHOST_CLASS = ASK_RESULT_BAR_GHOST_CLASS;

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

/** Keep's ready beat waits this long after the bar has arrived when the draft is keepable from the start. */
const KEEP_READY_AFTER_ARRIVAL_MS = 120;
/** The state marks beside the name. They pass `ask={false}`: the bar's own mark must not light the Ask box and rail as working. */
const CHECKING_ENERGY = energyView('proving');
const KEEPING_ENERGY = energyView('keeping');
/** The draft bar rises 8 px into its seat as the draft arrives. */
export const ASK_DRAFT_BAR_ARRIVE_MS = MOTION_MS.enter;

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
export function askDraftBarName(name: string, graph: CreativeAssignmentGraphV1 | null | undefined, kept: ReadonlyMap<string, string> | null = null): string {
  const state = askDraftState(graph, name, kept);
  return state ? ASK_DRAFT_BAR_COPY.stateName(state.label, signedPercentText(state.percent))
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
      }}><ZoomIn size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /><span className="group-data-[glyphs]/controls:sr-only">{ASK_COPY.seamLoupeShort}</span></button></AskTip>
    {/* `hidden` alone loses to the `grid` utility, which left the closed loupe showing; the class hides it too. */}
    <div id={id} hidden={!presence.mounted} role="region" aria-label={ASK_COPY.seamLoupeRegion} data-ask-seam-loupe="true"
      aria-hidden={presence.leaving || undefined}
      className={`absolute bottom-full left-3 z-[12] mb-2 origin-bottom-left ${open ? 'grid animate-pop-in' : presence.leaving ? 'pointer-events-none grid animate-pop-out' : 'hidden'} max-w-[calc(100vw-2rem)] gap-1.5 rounded-floating border border-border bg-panel-raised p-2 shadow-xl`}
      onKeyDown={event => {
        if (documentHistoryShortcut(event.nativeEvent) === 'redo') return;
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
          <div role="group" aria-label={ASK_COPY.seamLoupeRegion} className={SEGMENT_TRACK}>
            <button type="button" data-ask-seam-loupe-mode="before" aria-pressed={showBefore}
              className={BUTTON_SEGMENT}
              onClick={() => setView('before')}>{ASK_COPY.seamLoupeBeforeTab}</button>
            <button type="button" data-ask-seam-loupe-mode="after" aria-pressed={!showBefore}
              className={BUTTON_SEGMENT}
              onClick={() => setView('after')}>{ASK_COPY.seamLoupeAfterTab}</button>
          </div>
          <button type="button" aria-label={ASK_COPY.seamLoupeClose}
            className="btn btn-ghost focus-ring mo-press inline-flex h-6 w-6 items-center justify-center rounded text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
            onClick={() => { setOpen(false); toggleRef.current?.focus(); }}>
            <svg aria-hidden="true" focusable="false" width={12} height={12} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.25 * 16 / 12} strokeLinecap="round"><path d={ASK_BARE_CROSS_PATH} /></svg>
          </button>
        </div>
        <img src={showBefore ? result.beforeUrl : result.afterUrl} alt={showBefore ? ASK_COPY.seamLoupeBefore : ASK_COPY.seamLoupeAfter}
          width={result.width} height={result.height} style={{ width: result.width / dpr, height: result.height / dpr, maxWidth: 'none', imageRendering: 'pixelated' }} />
      </>
        : <p aria-live="polite" className="p-6 text-center text-[12px] text-secondary">{result === null ? ASK_COPY.seamLoupeEmpty : ASK_COPY.seamLoupeLoading}</p>}
    </div>
  </>;
}

export interface AskDraftComparisonControl {
  readonly active: 'local' | 'enhanced';
  readonly localLabel: string;
  readonly enhancedLabel: string;
  readonly enhancedPending?: boolean;
  readonly onSelect: (mode: 'local' | 'enhanced') => void;
  /** Optional previews for the versions strip tiles (Original, On device, Enhanced). */
  readonly originalThumbnail?: ReactNode;
  readonly originalThumbnailUrl?: string | null;
  readonly localThumbnail?: ReactNode;
  readonly localThumbnailUrl?: string | null;
  readonly enhancedThumbnail?: ReactNode;
  readonly enhancedThumbnailUrl?: string | null;
}

/** Corrections row mounted directly above the device draft bar (`AskRefineRow`). */
export interface AskDraftRefineControl {
  readonly hasMark?: boolean;
  /** False leaves "Only here" out (see `AskRefineRowView.scopable`). */
  readonly scopable?: boolean;
  /** False leaves "Try again" out (see `AskRefineRowView.retryable`). */
  readonly retryable?: boolean;
  readonly scalable?: boolean;
  readonly subjectBackground?: boolean;
  readonly notDoneParts?: readonly AskRefineNotDoneChip[];
  readonly draftKey?: string | null;
  readonly busy?: boolean;
  readonly blockedReason?: string | null;
  /** What these words would leave of the draft, read on this device: × is offered only for words that take out one part. */
  readonly previewWords?: (text: string) => CreativeAssignmentGraphV1 | null;
  readonly onSend: (text: string) => void;
  readonly onNudge?: (delta: -0.25 | 0.25) => void;
  readonly onScope: () => void;
  readonly onScopeNeedMark?: () => void;
  readonly onTryAgain: () => void;
  readonly onPickSubject?: () => void;
}

/** Kept or Discarded pill taking the bar's seat after a judgement (`AskKeptPill`). */
export interface AskDraftSettledControl {
  readonly kind: 'kept' | 'discarded';
  /** Remount key for each new judgement so the pill resets its timer cleanly. */
  readonly key?: string;
  /** Kept: the Keep is undone (from the pill, the thread or Edit > Undo), so the pill offers Keep again. */
  readonly undone?: boolean;
  /** The judgement was already answered in this seat, and Undo or Redo remounted its pill: it fades in, with no settle. */
  readonly returning?: boolean;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
  readonly onBringBack?: () => void;
  readonly onLeave?: () => void;
}

export interface AskDraftBarProps {
  /** The draft in plain words: the language lane's reply line once it exists, the person's own request until then. */
  readonly name: string;
  /** The draft on the photo; when it is one named slider the bar names it by its value ("Warmer +33%") instead. */
  readonly graph?: CreativeAssignmentGraphV1 | null;
  readonly keep: AskKeepControl;
  /**
   * Operation instances a standing Keep already holds. A request after a Keep builds on the kept graph, so without
   * this the bar would name and count the kept changes again ("Brighter · White background", "Keep 2 changes").
   */
  readonly keptOperations?: ReadonlySet<string> | null;
  /** The standing Keep's operations by instance, so a slider it set is named by the way this draft moved it. */
  readonly keptBefore?: ReadonlyMap<string, string> | null;
  /** Not drawn: Keep on the bar is always "Keep". Still accepted so the surface that mounts the bar need not change. */
  readonly keepLabel?: string;
  readonly onDiscard: () => void;
  readonly discardDisabled: boolean;
  /** The bar has just come back where the Kept or Discarded pill was: Keep and Discard wait a moment (`useHeldAfterSwap`). */
  readonly seatHeld?: 'held' | false;
  readonly holding: boolean;
  readonly onHoldChange: (holding: boolean) => void;
  /** Before can be shown: a current picture of the photo without the draft is in hand. */
  readonly beforeAvailable: boolean;
  readonly spotlight?: AskSpotlightPort;
  /** The amount control (strength of the newest unkept request); absent when there is nothing to scale. */
  readonly strength?: ReactNode;
  /** The look that strength scales, when the bar's own name is about a later request (`view.strength.earlierLook`). */
  readonly strengthLook?: string | null;
  /** Non-disruptive Local ($0) | Enhanced ($0.04) version switch when both drafts exist for this turn. */
  readonly draftComparison?: AskDraftComparisonControl | null;
  /** Corrections row mounted directly above the bar (`AskRefineRow`). */
  readonly refine?: AskDraftRefineControl | null;
  /** Enter in an empty Ask box keeps: Keep carries a small ↵ cap. */
  readonly enterKeeps?: boolean;
  /** Settled pill (`AskKeptPill`) taking the bar's seat for Kept or Discarded. */
  readonly settled?: AskDraftSettledControl | null;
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
  /** Lets Shift+Cmd+Z / Ctrl+Y from the draft bar route through the editor keymap while a draft stands open. */
  readonly shareRedoShortcut?: boolean;
}

function withoutKeptOperations(graph: CreativeAssignmentGraphV1 | null, kept: ReadonlySet<string> | null): CreativeAssignmentGraphV1 | null {
  return graph && kept?.size ? { ...graph, operations: graph.operations.filter(op => !kept.has(op.instanceId)) } : graph;
}

/**
 * An on-device draft on the shared result bar: `[what changed] [amount] · Before · Discard · Keep`. This is only the
 * adapter: it names the draft, says what Keep is doing, and gives the bar its seat. Chrome, not part of the photo: it
 * floats in the canvas's bottom-centre seat, which `useCanvasFitInsets` places beside or just above the view bar and
 * the bell and reserves only when the bar would otherwise cover the fitted photo. Keep is `useAskKeep`'s, the panel's own.
 */
export function AskDraftBar({ name, graph = null, keep, keptOperations = null, keptBefore = null, onDiscard, discardDisabled, seatHeld = false, holding, onHoldChange, beforeAvailable, spotlight, strength = null, strengthLook = null, draftComparison = null, refine = null, enterKeeps = false, settled = null, settledSpendLabel = null, outsidePreservedVerified = false, onKeepInteractionChange, barRef, seamLoupeRef, shareRedoShortcut = false }: AskDraftBarProps) {
  const unkeptGraph = withoutKeptOperations(graph, keptOperations);
  const draftParts = keep.samePhoto ? [] : askDraftParts(unkeptGraph);
  const state = askDraftState(unkeptGraph, name, keptBefore);
  const statePercent = useTweenedPercent(state?.label ?? null, state?.percent ?? null);
  const hasAmount = strength !== null && strength !== undefined && strength !== false;
  const look = hasAmount && strengthLook ? askLookLabel(strengthLook) : null;
  // One amount, said once: while the slider scales the very change the bar names, the value rides the slider's thumb
  // ("+23%") and the name is the change alone ("Warmer"). Without that slider the name carries its own value.
  const amountNamed = draftParts.length <= 1 && state !== null && statePercent !== null && hasAmount && look === null;
  const displayName = amountNamed ? state.label
    : state && statePercent !== null ? ASK_DRAFT_BAR_COPY.stateName(state.label, signedPercentText(statePercent))
      : askDraftBarTightPercents(stripResultBarTrailingPeriod(name));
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
  const settledRef = useRef(settled);
  settledRef.current = settled;
  const lastBarBoxRef = useRef<AskDraftBarSettleBox | null>(null);
  const previewingOriginalRef = useRef(false);
  // The bar rises 8 px into its seat as the draft arrives; reduced motion shows it in place.
  useLayoutEffect(() => {
    if (!section || settledRef.current || typeof section.animate !== 'function' || askReducedMotion()) return undefined;
    const animation = section.animate([{ opacity: 0, translate: '0 8px' }, { opacity: 1, translate: '0 0' }],
      { duration: ASK_DRAFT_BAR_ARRIVE_MS, easing: MOTION_EASE.out });
    return () => animation.cancel();
  }, [section]);
  // The bar leaves the way it came, on an inert copy, only when no settled pill replaces it in the seat.
  const kept = useRef(false);
  kept.current = askDraftBarKept(kept.current, keep);
  useLayoutEffect(() => {
    if (!section || settledRef.current) return undefined;
    const rect = section.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) lastBarBoxRef.current = { width: rect.width, height: rect.height };
    // The seat's own width lands a frame after the bar mounts, and until then the bar can wrap to two rows. The pill
    // settles from the box the bar had when it was judged: a taller one reserves more room and re-zooms the photo.
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (settledRef.current || section.offsetWidth <= 0) return;
      lastBarBoxRef.current = { width: section.offsetWidth, height: section.offsetHeight };
    });
    resize?.observe(section);
    return () => {
      resize?.disconnect();
      if (settledRef.current) return;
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
    // Cut short (Before shown, the bar leaving), the wait stays armed and starts again when Keep is next available.
    const timer = setTimeout(play, ASK_DRAFT_BAR_ARRIVE_MS + KEEP_READY_AFTER_ARRIVAL_MS);
    return () => clearTimeout(timer);
  }, [keep.checking, keep.canKeep, name]);
  if (!host) return null;
  // A Keep in flight holds the draft's frame on the canvas and replaces the photo when it lands, so a Before shown then
  // would compare against a photo that is about to change; the bar makes Before wait for the Keep to settle.
  // A refused Keep is said where it was pressed. A draft at rest says nothing: the bar's presence is the "draft".
  const status: AskResultBarStatus | null = keep.pending ? { kind: 'keeping', text: ASK_DRAFT_BAR_COPY.keeping, mark: <EnergyMark view={KEEPING_ENERGY} ask={false} /> }
    : keep.checking ? { kind: 'checking', text: ASK_COPY.checking, mark: <EnergyMark view={CHECKING_ENERGY} ask={false} /> }
      : keep.samePhoto ? { kind: 'same-photo', text: ASK_COPY.samePhoto }
        : keep.unchecked ? { kind: 'unchecked', text: keep.unproven ? ASK_DRAFT_BAR_COPY.unproven : ASK_DRAFT_BAR_COPY.unchecked }
          : keep.failure ? { kind: 'keep-failed', text: ASK_DRAFT_BAR_COPY.keepFailed } : null;
  const versionsList: readonly AskVersion[] = draftComparison ? [
    { id: 'local', label: draftComparison.localLabel, thumbnail: draftComparison.localThumbnail, thumbnailUrl: draftComparison.localThumbnailUrl },
    { id: 'enhanced', label: draftComparison.enhancedLabel, improving: draftComparison.enhancedPending === true,
      thumbnail: draftComparison.enhancedThumbnail, thumbnailUrl: draftComparison.enhancedThumbnailUrl },
  ] : [];
  const versions = draftComparison ? <Suspense fallback={null}><AskVersionsStrip
    original={{ thumbnail: draftComparison.originalThumbnail, thumbnailUrl: draftComparison.originalThumbnailUrl }}
    versions={versionsList}
    selectedId={holding && !previewingOriginalRef.current ? ASK_VERSION_ORIGINAL_ID : draftComparison.active}
    busy={keep.pending}
    onPreview={id => {
      if (id === ASK_VERSION_ORIGINAL_ID) {
        if (!holding && beforeAvailable) {
          previewingOriginalRef.current = true;
          onHoldChange(true);
        }
      } else if (previewingOriginalRef.current) {
        previewingOriginalRef.current = false;
        onHoldChange(false);
      }
    }}
    onSelect={id => {
      previewingOriginalRef.current = false;
      if (id === ASK_VERSION_ORIGINAL_ID) {
        if (!holding && beforeAvailable) onHoldChange(true);
        return;
      }
      if (holding) onHoldChange(false);
      if (id === 'local' || id === 'enhanced') draftComparison.onSelect(id);
    }}
  /></Suspense> : null;
  const refineRow = refine ? <Suspense fallback={null}><AskRefineRow
    view={{
      kind: 'device',
      hasMark: Boolean(refine.hasMark),
      ...(refine.scopable === undefined ? {} : { scopable: refine.scopable }),
      ...(refine.retryable === undefined ? {} : { retryable: refine.retryable }),
      scalable: refine.scalable ?? hasAmount,
      amountOnBar: hasAmount,
      subjectBackground: refine.subjectBackground,
      notDoneParts: refine.notDoneParts,
    }}
    draftKey={refine.draftKey ?? null}
    busy={Boolean(refine.busy || keep.pending)}
    blockedReason={refine.blockedReason ?? null}
    onSend={refine.onSend}
    onNudge={refine.onNudge}
    onScope={refine.onScope}
    onScopeNeedMark={refine.onScopeNeedMark}
    onTryAgain={refine.onTryAgain}
    onPickSubject={refine.onPickSubject}
  /></Suspense> : null;
  const aboveContent = versions || refineRow ? <>{versions}{refineRow}</> : null;
  // Only the last part carries ×, and only when some words take out that part alone: "Undo that" takes back a whole
  // request, which can hold several parts.
  const removeLast = draftParts.length > 1 && refine?.previewWords && !refine.busy
    ? askDraftPartRemovalWords(unkeptGraph, draftParts, draftParts.length - 1, text => withoutKeptOperations(refine.previewWords?.(text) ?? null, keptOperations)) : null;
  const barParts: readonly AskResultBarPart[] | undefined = draftParts.length > 1
    ? draftParts.map((part, index) => index === draftParts.length - 1 && refine && removeLast
      ? { key: part.key, name: part.name, onRemove: () => refine.onSend(removeLast) }
      : { key: part.key, name: part.name })
    : undefined;
  const settledPill = settled ? <Suspense fallback={null}><AskKeptPill
    key={settled.key ?? settled.kind}
    kind={settled.kind}
    undone={settled.undone}
    returning={settled.returning}
    onUndo={settled.onUndo}
    onRedo={settled.onRedo}
    onBringBack={settled.onBringBack}
    onLeave={settled.onLeave}
    from={lastBarBoxRef.current}
    placement="inline"
  /></Suspense> : null;
  // Spend and the verified zero sit at the end of the bar's one line, where an engine result also says what to check.
  const lineEnd = settledSpendLabel || outsidePreservedVerified ? <>
    {settledSpendLabel ? <span data-ask-settled-spend="true" className="numeric">{settledSpendLabel}</span> : null}
    {outsidePreservedVerified ? <span data-ask-zero-outside-badge="true" title={PIXEL_LOCK_COPY.zeroOutsideSentence} className="text-primary">{ASK_COPY.zeroOutsideBadge}</span> : null}
  </> : null;
  // Ask's own chrome over the photo, so the editor's keymap leaves its keys to Ask (H is not the Hand tool here).
  return createPortal(<AskResultAmountContext.Provider value={amountNamed ? signedPercentText(statePercent) : null}>
    <AskResultBar rootRef={sectionRef} label={ASK_COPY.draftBar} name={displayName} status={status}
      rootProps={{ 'data-ask-draft-bar': 'true', 'data-automation-workspace-host': 'true', ...(shareRedoShortcut ? { 'data-ask-redo-shortcut': 'true' } : {}) }}
      className="absolute z-[9] -translate-x-1/2"
      style={{ bottom: 'var(--canvas-draft-bottom, 12px)', left: 'var(--canvas-draft-x, 50%)',
        width: 'var(--canvas-draft-width, calc(100% - 24px))', maxWidth: 640 } as CSSProperties}
      amount={hasAmount ? strength : null} amountOf={look && strengthLook ? { short: look, full: ASK_COPY.strengthOf(look) } : null}
      parts={barParts} enterKeeps={enterKeeps} settled={settledPill}
      before={{ showing: holding, available: beforeAvailable, onChange: onHoldChange,
        // While a Keep settles there is nothing to inspect at 1:1.
        inspect: spotlight && !keep.pending ? <AskSeamLoupe key={spotlight.frameId} spotlight={spotlight} holding={holding} handleRef={seamLoupeRef} /> : null }}
      discard={{ disabled: discardDisabled, onDiscard: () => { markAskDraftBarDiscarded(section); onDiscard(); } }}
      keep={{ onKeep: keep.keep, canKeep: keep.canKeep, reason: keep.reason, pending: keep.pending, checking: keep.checking, hidden: keep.samePhoto, beat: readyBeat, seatHeld,
        onInteractionChange: onKeepInteractionChange }}
      above={aboveContent} checkLine={lineEnd ? { text: '', end: lineEnd } : null} />
  </AskResultAmountContext.Provider>, host);
}
