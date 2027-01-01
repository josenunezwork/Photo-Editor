import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import * as Dialog from '@radix-ui/react-dialog';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { ProjectMethodInspectorReferencePair, ProjectMethodInspectorViewControls, ProjectMethodInspectorViewport, type InspectorMode, type InspectorSide, type InspectorViewportCandidate } from './ProjectMethodInspectorViewport';
import { ProjectMethodInspectorDraft, type ProjectMethodInspectorDraftReader } from './ProjectMethodInspectorDraft';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { ArrowLeft, ChevronLeft, ChevronRight, CircleMinus, Undo2 } from 'lucide-react';
import { Tooltip } from '@/ui/primitives';
import { useBeforeKeyPeek } from '@/ui/hooks/useBeforePress';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { MOTION_EASE, MOTION_MS, motionStill } from '@/ui/primitives/motion';
import { BUSY_FULL, KEY_CAP } from '@/ui/projects/projectButtonStyles';
import { PROJECT_HEADER_PRIMARY, PROJECT_TOOLBAR_GHOST } from '@/ui/projects/projectToolbarStyles';
import { DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';
import type { ProjectMethodGuides } from './projectMethodGuides';
import { compareWithReference, measureResult, referenceDifferenceLine } from './projectMethodResultDifference';

/**
 * Warms the neighbouring photos' full-size results (next first) while the person looks at this one. Review passes the
 * rasters' own `prefetch`; the inspector never decodes ahead by itself.
 */
export type ProjectMethodInspectorPrefetch = (ordinals: readonly number[]) => void;

/** What the inspector draws from. Review's rasters are one; the look-through brings its own, which can show a photo at once. */
export interface InspectorPictures extends Pick<ProjectMethodReviewRasters, 'subscribe' | 'snapshot' | 'matches' | 'release'> {
  readonly inspect: (ordinal: number) => Promise<InspectorPicture | undefined>;
  /** What is here already: the full result, or its small draft on the same plane until the full one has come. */
  readonly now?: (ordinal: number) => { readonly inspection?: InspectorPicture; readonly glance?: InspectorViewportCandidate };
  readonly glance?: (ordinal: number) => Promise<InspectorViewportCandidate | null>;
}
type InspectorPicture = Pick<ProjectMethodInspection, 'jobId' | 'ordinal'> & {
  readonly result: Extract<ProjectMethodInspection['result'], { kind: 'needs-check' }> | { readonly kind: 'full'; readonly record: { readonly candidate: InspectorViewportCandidate } };
};

interface InspectorProps {
  readonly jobId: string;
  readonly plan?: AutomationJobPlan;
  readonly ordinal: number;
  readonly title: string;
  readonly rasters: InspectorPictures | null;
  readonly refresh: unknown;
  readonly ready: boolean;
  readonly previous?: () => void;
  readonly next?: () => void;
  readonly held?: boolean;
  readonly holdDisabled?: boolean;
  readonly onHold?: (ordinal: number) => void;
  /** Takes the last decision back; without it there is no Undo button. */
  readonly undo?: () => void;
  /** 100% when omitted. */
  readonly opensIn?: InspectorMode;
  readonly keepDisabled?: boolean;
  readonly keeping?: boolean;
  readonly onKeep?: (ordinal: number) => void;
  readonly onClose: () => void;
  readonly returnFocus: () => HTMLElement | null;
  /** The Look's framing; without it there is no Guides control. */
  readonly guides?: ProjectMethodGuides | null;
  /** Owned by Review so the choice outlives one inspector session. */
  readonly autoAdvance?: boolean;
  readonly onAutoAdvance?: (on: boolean) => void;
  readonly nextOrdinal?: number;
  readonly previousOrdinal?: number;
  readonly prefetch?: ProjectMethodInspectorPrefetch;
  /** Review's own Open in Editor handler for this photo; the button is the opener it returns focus to. */
  readonly onOpenInEditor?: (opener: HTMLButtonElement) => void;
  /** Reads the prepared draft, shown when no full-size raster exists. */
  readonly readDraft?: ProjectMethodInspectorDraftReader;
  /** The result pinned as Reference in Review; the Reference side is offered on every other photo. */
  readonly reference?: { readonly ordinal: number; readonly title: string } | null;
  /**
   * Words for the hold control and the key help, for a caller that is not the Looks dialog. With `keys` the help under
   * the photo is drawn as key caps; `help` stays the sentence a screen reader hears, so give both the same keys.
   */
  readonly labels?: { readonly hold: string; readonly held: string; readonly help: string; readonly keys?: readonly { readonly cap: string; readonly does: string }[] };
  /** Drawn after the title, e.g. "Spot check 4 of 13". */
  readonly position?: string;
  /** Draws the keys along the bottom for a caller that gives no `labels`. */
  readonly keyHelp?: boolean;
  /** Why this photo was not kept, in one line under it: the card that says so is behind this view. */
  readonly notice?: string | null;
  /**
   * Called when this ordinal's pixels are on screen, and again if they change from draft to full size. A Look whose
   * results were never drafts draws its full-size result through the draft reader, so that reports 'full-size'.
   */
  readonly onShown?: (ordinal: number, view: 'full-size' | 'draft') => void;
}

/** The pinned result as the inspector holds it: undefined while loading, null when it has no full-size result. */
interface ReferenceLoad {
  readonly ordinal: number;
  readonly candidate: InspectorViewportCandidate | null | undefined;
  readonly reason?: string;
}
/** What the pixels need to draw the Reference side; `disabledReason` keeps the item but disables it. */
interface ReferenceView {
  readonly title: string;
  readonly load: ReferenceLoad | null;
  readonly swapped: boolean;
  readonly disabledReason?: string;
}
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
const INTERACTIVE = 'button, a[href], summary, [role="button"], [role="link"]';
const subscribeUnavailable = () => () => undefined;
const unavailableSnapshot = () => 0;
// The shared keyboard sheet is only fetched when someone presses "?" inside the inspector.
const ShortcutsDialog = retryableSurface(
  async () => ({ default: (await import('@/ui/dialogs/ShortcutsDialog')).ShortcutsDialog }),
  'Keyboard Shortcuts',
  'dialog',
  { widthClass: 'w-[min(720px,calc(100vw-24px))]', rows: 10 },
);

export function ProjectMethodInspector(props: InspectorProps) {
  const {
    jobId, plan, ordinal, title, rasters, refresh, ready, previous, next,
    held = false, holdDisabled = false, onHold, keepDisabled: keepUnavailable = false, keeping = false, onKeep,
    onClose, returnFocus, guides = null, autoAdvance = false, onAutoAdvance, nextOrdinal, previousOrdinal, prefetch, onOpenInEditor, readDraft,
    reference = null, labels, position, onShown, keyHelp = false, notice = null, undo, opensIn = 'actual',
  } = props;
  const editorButton = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const revision = useSyncExternalStore(rasters?.subscribe ?? subscribeUnavailable, rasters?.snapshot ?? unavailableSnapshot);
  const valid = ready && !!plan && !!rasters?.matches(plan, jobId);
  // Replacing this child clears its pixels before paint, including same-ordinal ledger refreshes.
  // While Keep runs on the same photo, hold the already-loaded pixels instead of blanking the view.
  const [identity, setIdentity] = useState({ jobId, ordinal, rasters, refresh, revision, valid, sequence: 0 });
  const samePhotoWhileKeeping = keeping && identity.jobId === jobId && identity.ordinal === ordinal;
  if (!samePhotoWhileKeeping && (identity.jobId !== jobId || identity.ordinal !== ordinal || identity.rasters !== rasters
    || identity.refresh !== refresh || identity.revision !== revision || identity.valid !== valid)) {
    setIdentity({ jobId, ordinal, rasters, refresh, revision, valid, sequence: identity.sequence + 1 });
  }
  // A Keep that lands moves on to the next photo by itself, so that photo's Keep arrives under the same press: the second
  // click of a double click, or a second Enter, must not keep a result nobody has looked at. Paging is off while a Keep
  // runs, so a photo that changes straight from keeping is that move; Previous and Next hold nothing.
  const [seen, setSeen] = useState({ ordinal, keeping, movedOn: 0 });
  if (seen.ordinal !== ordinal || seen.keeping !== keeping) {
    setSeen({ ordinal, keeping, movedOn: seen.keeping && seen.ordinal !== ordinal ? seen.movedOn + 1 : seen.movedOn });
  }
  const keepHeld = useHeldAfterSwap(`keep-after-${seen.movedOn}`);
  const keepDisabled = keepUnavailable || keepHeld;
  // Fit and Before/After belong to the inspector, not to one photo, so they survive Previous and Next.
  const [mode, setMode] = useState<InspectorMode>(opensIn);
  const [side, setSide] = useState<InspectorSide>('after');
  const [splitShare, setSplitShare] = useState(0.5);
  const beginBeforePeek = useBeforeKeyPeek();
  const [showGuides, setShowGuides] = useState(false);
  // Reference: the pinned result beside this one. Swapping outlives Previous and Next, like the side itself.
  const [swapped, setSwapped] = useState(false);
  const [referenceLoad, setReferenceLoad] = useState<ReferenceLoad | null>(null);
  const referenceOrdinal = reference && reference.ordinal !== ordinal ? reference.ordinal : null;
  if (side === 'reference' && !reference) setSide('after');
  // The ordinal a load was started for; reset when the pin moves so the new one loads.
  const requested = useRef<number | null>(null);
  if (referenceLoad && referenceLoad.ordinal !== reference?.ordinal) {
    requested.current = null;
    setReferenceLoad(null);
  }
  const referenceFailed = referenceLoad?.ordinal === referenceOrdinal && referenceLoad?.candidate === null;
  const shownSide: InspectorSide = side === 'reference' && (referenceOrdinal === null || referenceFailed) ? 'after' : side;
  const wantReference = shownSide === 'reference' && referenceOrdinal !== null && valid;
  useEffect(() => {
    // Loaded only once Reference is chosen, through the same loader as the open photo.
    if (!wantReference || !rasters || referenceOrdinal === null || requested.current === referenceOrdinal) return;
    requested.current = referenceOrdinal;
    let active = true;
    let settled = false;
    setReferenceLoad({ ordinal: referenceOrdinal, candidate: undefined });
    const settle = (load: ReferenceLoad) => { settled = true; if (active) setReferenceLoad(load); };
    void rasters.inspect(referenceOrdinal).then(value => {
      const result = value?.ordinal === referenceOrdinal ? value.result : undefined;
      settle(result?.kind === 'full' ? { ordinal: referenceOrdinal, candidate: result.record.candidate }
        : { ordinal: referenceOrdinal, candidate: null, reason: result ? COPY.referenceUnavailable : COPY.referenceDraft });
    }).catch(() => settle({ ordinal: referenceOrdinal, candidate: null, reason: COPY.referenceUnavailable }));
    return () => {
      active = false;
      if (settled) return;
      // Left before it arrived: forget the request so choosing Reference again starts it afresh.
      if (requested.current === referenceOrdinal) requested.current = null;
      setReferenceLoad(current => current?.ordinal === referenceOrdinal && current.candidate === undefined ? null : current);
    };
  }, [wantReference, rasters, referenceOrdinal]);
  // Two full results at most: the pinned one is let go on close and when the pin moves or clears.
  const heldReference = referenceLoad?.candidate ? referenceLoad.ordinal : null;
  const releaseState = useRef({ rasters, ordinal });
  releaseState.current = { rasters, ordinal };
  useEffect(() => {
    if (heldReference === null) return;
    return () => { if (releaseState.current.ordinal !== heldReference) releaseState.current.rasters?.release(heldReference); };
  }, [heldReference]);
  const referenceView: ReferenceView | null = referenceOrdinal === null || !reference ? null : {
    title: reference.title,
    load: referenceLoad?.ordinal === referenceOrdinal ? referenceLoad : null,
    swapped,
    disabledReason: !valid ? COPY.referenceDraft : referenceFailed ? referenceLoad?.reason ?? COPY.referenceUnavailable : undefined,
  };
  // The view controls live in the bar but only exist while a full-size result is on screen (never 100% for a failed check).
  const [controlsSlot, setControlsSlot] = useState<HTMLElement | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const wasShortcutsOpen = useRef(false);
  useEffect(() => {
    if (wasShortcutsOpen.current && !shortcutsOpen) {
      const target = content.current?.querySelector<HTMLElement>('[role="region"][tabindex="0"]') ?? content.current;
      target?.focus({ preventScroll: true });
    }
    wasShortcutsOpen.current = shortcutsOpen;
  }, [shortcutsOpen]);
  const hold = () => {
    if (!onHold || holdDisabled) return;
    onHold(ordinal);
    // Only marking a photo held moves on; Unhold is a correction on the photo in front of you.
    if (autoAdvance && !held) next?.();
  };
  const keys = labels ? labels.keys
    : keyHelp ? COPY.keys.filter(({ cap }) => cap === 'Enter' ? Boolean(onKeep) : cap === 'H' ? Boolean(onHold) : true) : undefined;
  const pixels = <InspectorPixels key={identity.sequence} jobId={jobId} ordinal={ordinal} rasters={valid ? rasters : null}
    keeping={keeping} mode={mode} side={shownSide} reference={referenceView} controlsSlot={controlsSlot} onMode={setMode} onSide={setSide} splitShare={splitShare} onSplitShare={setSplitShare} guides={showGuides ? guides : null}
    nextOrdinal={nextOrdinal} previousOrdinal={previousOrdinal} prefetch={prefetch} readDraft={readDraft} onShown={onShown} />;
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={DIALOG_OVERLAY_CLASS} />
      <Dialog.Content aria-describedby="method-inspector-help" className="fixed inset-4 z-dialog flex min-h-0 flex-col overflow-hidden rounded-dialog bg-elevated text-primary [box-shadow:var(--shadow-dialog)] outline-none data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out"
        data-gimpshop-focus-layer="true"
        ref={content}
        onOpenAutoFocus={event => {
          event.preventDefault();
          const target = content.current?.querySelector<HTMLElement>('[role="region"][tabindex="0"]') ?? content.current;
          target?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const target = returnFocus();
          target?.focus({ preventScroll: true });
          target?.scrollIntoView?.({ block: 'nearest' });
        }}
        onEscapeKeyDown={event => {
          if (shortcutsOpen) return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
        onKeyDown={event => {
          if (shortcutsOpen) return;
          if (event.key === '?') {
            if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing
              || !(event.target instanceof Element) || event.target.closest(EDITABLE)) return;
            event.preventDefault();
            event.stopPropagation();
            setShortcutsOpen(true);
            return;
          }
          const key = event.key.toLowerCase();
          const gridKey = key === 'j' || key === 'k' || key === 'h';
          // Review's grid listens for J/K/H too. It must never move or toggle behind the open inspector.
          if (gridKey) event.stopPropagation();
          if (!gridKey && key !== 'f' && key !== 'b' && key !== 'enter' && key !== 'g' && key !== 'a' && key !== 's' && key !== 'e' && key !== 'r') return;
          if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing
            || !(event.target instanceof Element) || event.target.closest(EDITABLE)) return;
          if (key === 'enter') {
            // Leave Enter alone on buttons and links in the header and toolbar.
            if (!onKeep || keepDisabled || event.target.closest(INTERACTIVE)) return;
            event.preventDefault();
            event.stopPropagation();
            // Held down, Enter would keep photo after photo.
            if (!event.repeat) onKeep(ordinal);
            return;
          }
          if (key === 'h') {
            if (!onHold || holdDisabled) return;
            event.preventDefault();
            event.stopPropagation();
            // Held down, H would set photo after photo aside.
            if (!event.repeat) hold();
            return;
          }
          if ((key === 'g' && !guides) || (key === 'a' && !onAutoAdvance) || (key === 'e' && (!onOpenInEditor || !editorButton.current))
            || (key === 'r' && shownSide !== 'reference')) return;
          event.preventDefault();
          event.stopPropagation();
          if (key === 'j') next?.();
          else if (key === 'k') previous?.();
          else if (key === 'f') setMode(current => current === 'fit' ? 'actual' : 'fit');
          else if (key === 'g') setShowGuides(current => !current);
          else if (key === 'a') onAutoAdvance?.(!autoAdvance);
          else if (key === 's') setSide(current => current === 'split' ? 'after' : 'split');
          else if (key === 'e') onOpenInEditor?.(editorButton.current!);
          else if (key === 'r') setSwapped(current => !current);
          else if (!event.repeat) {
            beginBeforePeek(side === 'before' ? null : () => setSide(current => current === 'before' ? side : current));
            setSide(side === 'before' ? 'after' : 'before');
          }
        }}>
        <div className="grid h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-hairline px-3">
          <div className="flex min-w-0 items-center gap-1">
            <Tooltip content={COPY.backTip} side="bottom">
              <button aria-label={COPY.close} className={`${PROJECT_TOOLBAR_GHOST} px-1.5`} onClick={onClose} type="button">
                <ArrowLeft aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip>
            <Dialog.Title className="min-w-0 truncate text-[13px] font-semibold">{COPY.title(title)}</Dialog.Title>
            {/* Previous and Next stand either side of the position counter they move; icon-only at 28 px, named by aria-label and tooltip. */}
            <Tooltip content={COPY.previous} side="bottom">
              <button {...busyRefusal(!previous, previous)} aria-label={COPY.previous} className={`${PROJECT_TOOLBAR_GHOST} px-1.5`} type="button">
                <ChevronLeft aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip>
            {position ? <span className="shrink-0 tabular-nums text-[12px] text-secondary" data-inspector-position>{position}</span> : null}
            <Tooltip content={COPY.next} side="bottom">
              <button {...busyRefusal(!next, next)} aria-label={COPY.next} className={`${PROJECT_TOOLBAR_GHOST} px-1.5`} type="button">
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip>
          </div>
          <div className="flex justify-center" ref={setControlsSlot} />
          <div className="flex min-w-0 items-center justify-end gap-1">
            {undo ? <Tooltip content={COPY.undoTip} side="bottom">
              <button onClick={undo} aria-label={COPY.undo} className={`${PROJECT_TOOLBAR_GHOST} px-1.5`} type="button">
                <Undo2 aria-hidden="true" className="h-4 w-4" />
              </button>
            </Tooltip> : null}
            {/* Hold, Previous, Next and Keep refuse a press while they cannot act but stay focusable: natively disabled, the one just clicked would drop focus to the page and the dialog's keys would stop. */}
            {onHold ? <button {...busyRefusal(holdDisabled, hold)} aria-pressed={held} className={PROJECT_TOOLBAR_GHOST} type="button">{held ? <CircleMinus aria-hidden="true" className="h-3.5 w-3.5" /> : null}{held ? labels?.held ?? COPY.held : labels?.hold ?? COPY.hold}</button> : null}
            {onHold && onAutoAdvance ? <Tooltip content={COPY.autoAdvanceTip} side="bottom">
              <button aria-pressed={autoAdvance} className={PROJECT_TOOLBAR_GHOST} onClick={() => onAutoAdvance(!autoAdvance)} type="button">{COPY.autoAdvance}</button>
            </Tooltip> : null}
            {guides ? <button aria-pressed={showGuides} className={PROJECT_TOOLBAR_GHOST} onClick={() => setShowGuides(current => !current)} type="button">{COPY.guides}</button> : null}
            {onOpenInEditor ? <button className={PROJECT_TOOLBAR_GHOST} onClick={event => onOpenInEditor(event.currentTarget)} ref={editorButton} type="button">{COPY.openInEditor}</button> : null}
            {/* While this photo is being kept the label keeps its place unseen under the ring, so the button's width holds; the name is said again because an unseen label is not read. */}
            {onKeep ? <button {...busyRefusal(keepDisabled, () => onKeep(ordinal))} aria-busy={samePhotoWhileKeeping || undefined} aria-label={samePhotoWhileKeeping ? COPY.keep : undefined}
              className={`${PROJECT_HEADER_PRIMARY} ${BUSY_FULL} relative ml-2`} type="button">
              <span className={samePhotoWhileKeeping ? 'invisible' : undefined}>{COPY.keep}</span>
              {samePhotoWhileKeeping ? <span className="absolute inset-0 grid place-items-center"><BusyMark size={12} onFill /></span> : null}
            </button> : null}
          </div>
        </div>
        <Dialog.Description className="sr-only" id="method-inspector-help">{labels?.help ?? COPY.help}</Dialog.Description>
        {labels ? <ArrivingResult key={ordinal}>{pixels}</ArrivingResult> : pixels}
        {notice ? <p className="shrink-0 border-t border-hairline bg-dialog-footer px-3 py-1.5 text-center text-[12px] text-primary" data-inspector-notice role="status">{notice}</p> : null}
        {keys ? <p className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-hairline bg-dialog-footer px-3 py-1.5 text-[12px] text-secondary" aria-hidden="true" data-inspector-key-help>
          {keys.map(key => <span key={key.cap} className="inline-flex items-center gap-1.5 whitespace-nowrap"><kbd className={KEY_CAP}>{key.cap}</kbd>{key.does}</span>)}
        </p> : labels ? <p className="shrink-0 border-t border-hairline bg-dialog-footer px-3 py-1.5 text-center text-[12px] text-secondary" aria-hidden="true" data-inspector-key-help>{labels.help}</p> : null}
        {shortcutsOpen ? <Suspense fallback={null}><ShortcutsDialog context="review" onOpenChange={setShortcutsOpen} open /></Suspense> : null}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

/**
 * The look-through's next result settles in: opacity only, over `swap`, once per photo (the caller keys it by ordinal).
 * The animation runs over a layer that is already whole, so the result can be judged or kept from its first frame, and
 * reduced motion, or a browser without Web Animations, shows it at once. It takes the viewport's place in the
 * dialog's column so the photo fills it as before.
 */
function ArrivingResult({ children }: { readonly children: ReactNode }) {
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = layer.current;
    if (!el || motionStill() || typeof el.animate !== 'function') return;
    const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.swap, easing: MOTION_EASE.settle });
    return () => { fade.cancel(); };
  }, []);
  return <div className="flex min-h-0 flex-1 flex-col" data-inspector-arriving ref={layer}>{children}</div>;
}

function InspectorPixels({ jobId, ordinal, rasters, keeping, mode, side, reference, controlsSlot, onMode, onSide, splitShare, onSplitShare, guides, nextOrdinal, previousOrdinal, prefetch, readDraft, onShown }: Pick<InspectorProps, 'jobId' | 'ordinal' | 'rasters' | 'nextOrdinal' | 'previousOrdinal' | 'prefetch' | 'readDraft' | 'onShown'> & {
  readonly guides: ProjectMethodGuides | null;
  readonly reference: ReferenceView | null;
  readonly keeping: boolean;
  readonly mode: InspectorMode;
  readonly side: InspectorSide;
  readonly controlsSlot: HTMLElement | null;
  readonly onMode: (mode: InspectorMode) => void;
  readonly onSide: (side: InspectorSide) => void;
  readonly splitShare: number;
  readonly onSplitShare: (share: number) => void;
}) {
  const [load, setLoad] = useState<InspectorPicture | null | undefined>(() => rasters?.now?.(ordinal).inspection);
  const [glance, setGlance] = useState<InspectorViewportCandidate | null | undefined>(() => rasters?.now?.(ordinal).glance);
  useEffect(() => {
    let active = true;
    if (!rasters) {
      if (!keeping) setLoad(null);
      return;
    }
    void rasters.glance?.(ordinal).then(value => { if (active) setGlance(value); });
    void rasters.inspect(ordinal).then(value => {
      if (active) setLoad(value?.jobId === jobId && value.ordinal === ordinal ? value : null);
    }).catch(() => { if (active) setLoad(null); });
    return () => { active = false; };
  }, [jobId, ordinal, rasters, keeping]);
  const result = load?.result;
  // Ask for the neighbours only once this one has arrived, so they never compete with the photo on screen.
  const loaded = Boolean(result);
  const prefetchRef = useRef(prefetch);
  prefetchRef.current = prefetch;
  useEffect(() => {
    const neighbours = [nextOrdinal, previousOrdinal].filter((value): value is number => value !== undefined);
    if (loaded && neighbours.length) prefetchRef.current?.(neighbours);
  }, [loaded, nextOrdinal, previousOrdinal]);
  const shownRef = useRef(onShown);
  shownRef.current = onShown;
  const drawsDraft = (!rasters && !(keeping && result)) || load === null;
  const full = !drawsDraft && result?.kind === 'full';
  useEffect(() => {
    if (full) shownRef.current?.(ordinal, 'full-size');
  }, [ordinal, full]);
  // The small draft stands on the plane of the result, so the result sharpens where it is. It has no Before of its own.
  const glanced = !drawsDraft && !result && side === 'after' ? glance : null;
  const glancing = Boolean(glanced);
  // A failed full-size check is what the person sees of this photo, so it can be decided too.
  const saysWhy = !drawsDraft && result?.kind === 'needs-check';
  useEffect(() => {
    if (glancing || saysWhy) shownRef.current?.(ordinal, 'draft');
  }, [ordinal, glancing, saysWhy]);
  // The draft view reads its own pixels; only a caller that asked is told what they were.
  const read: ProjectMethodInspectorDraftReader | undefined = onShown && readDraft ? async at => {
    const value = await readDraft(at);
    if (value) shownRef.current?.(at, value.deferredRaster ? 'draft' : 'full-size');
    return value;
  } : readDraft;
  if (drawsDraft) return <ProjectMethodInspectorDraft ordinal={ordinal} read={read} mode={mode} side={side === 'reference' ? 'after' : side}
    controlsSlot={controlsSlot} onMode={onMode} onSide={onSide} splitShare={splitShare} onSplitShare={onSplitShare} guides={guides} reference={reference ? { disabledReason: COPY.referenceDraft } : null} />;
  const controls = controlsSlot ? createPortal(<ProjectMethodInspectorViewControls allowSplit mode={mode} side={side} onMode={onMode} onSide={onSide}
    reference={reference ? { disabledReason: reference.disabledReason } : null} />, controlsSlot) : null;
  const picture = result?.kind === 'full' ? result.record.candidate : glanced;
  if (!result && !picture) return <>{rasters?.now ? controls : null}<p className="wait-quiet min-h-0 flex-1 p-4 text-[13px]" role="status">{COPY.loading}</p></>;
  if (result?.kind === 'needs-check') return <p className="p-4 text-[13px]" role="status">{COPY.failed(result.receipt.failures, {
    subjectRoute: result.receipt.subject?.route,
    capability: {
      failedCapability: result.receipt.failedCapability,
      capabilityVerdicts: result.receipt.capabilityVerdicts,
      capabilityMeasurements: result.receipt.capabilityMeasurements,
      logoPlace: result.receipt.logoPlace,
    },
  })}</p>;
  if (!picture) return null;
  if (side === 'reference' && reference) {
    const pinned = reference.load?.candidate;
    if (!pinned) return <>{controls}<p className="wait-quiet p-4 text-[13px]" role="status">{COPY.referenceLoading}</p></>;
    const current = picture;
    const pair = reference.swapped
      ? { left: current, right: pinned, leftLabel: COPY.thisSide, rightLabel: COPY.referenceSide }
      : { left: pinned, right: current, leftLabel: COPY.referenceSide, rightLabel: COPY.thisSide };
    return <>
      {controls}
      <ProjectMethodInspectorReferencePair key={ordinal} {...pair} guides={guides} mode={mode} />
      <ReferenceDifference current={current} pinned={pinned} />
    </>;
  }
  return <>
    {controls}
    <ProjectMethodInspectorViewport candidate={picture} centerOnProduct guides={guides} mode={mode} onSplitShare={onSplitShare} side={side} splitShare={splitShare} />
    {result ? null : <p className="wait-quiet pointer-events-none absolute bottom-12 left-2 rounded-full bg-[var(--bg-floating)] px-2 py-0.5 text-[11px] leading-4 text-secondary backdrop-blur-sm" data-inspector-draft role="status">{COPY.loading}</p>}
  </>;
}

/** One line under the pair, in the grid's words: how this result differs from the pinned one. */
function ReferenceDifference({ current, pinned }: { readonly current: InspectorViewportCandidate; readonly pinned: InspectorViewportCandidate }) {
  const line = useMemo(() => {
    const row = measureResult('current', current.preview);
    const reference = measureResult('reference', pinned.preview);
    if (!row || !reference) return null;
    const reason = compareWithReference(row, reference)?.reason;
    return reason ? referenceDifferenceLine(reason) : COPY.referenceMatches;
  }, [current, pinned]);
  return line ? <p className="shrink-0 border-t border-hairline bg-dialog-footer px-3 py-1.5 text-center text-[12px] text-primary" data-inspector-reference-difference role="status">{line}</p> : null;
}
