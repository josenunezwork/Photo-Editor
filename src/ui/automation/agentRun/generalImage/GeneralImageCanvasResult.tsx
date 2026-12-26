import { generalImagePartialMask } from './generalImagePartialMask';
import { generalImageResultPlacement } from './generalImageResultPlacement';
import { generalImageResultPresentation, type GeneralImageResultLineInput } from './generalImageResultLine';
import { useCandidateImageUrl } from './useCandidateImageUrl';
import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type CSSProperties, type MutableRefObject, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import { nativeLayerKey, resultImageElementPixels, ResultScreenCanvas, useResultScreenLayers } from './resultScreenCanvas';
import { createPortal } from 'react-dom';
import { GeneralImagePaidHoldDisclosure } from './generalImagePaidDisclosure';
import { GeneralImageRetry } from './GeneralImageRetry';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import type { GeneralImageCapture, GeneralImagePartialPreview, GeneralImagePixels, GeneralImageRemovalSeed, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { useEditorStore } from '@/state/editorStore';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { AskResultBar, type AskResultBarStatus } from '@/ui/automation/agentRun/creative/partner/AskResultBar';
import { AskVersionsStrip, type AskVersion } from '@/ui/automation/agentRun/creative/partner/AskVersionsStrip';
import { ASK_VERSION_ORIGINAL_ID } from '@/ui/automation/agentRun/creative/partner/askVersionsSelection';
import { AskKeptPill } from '@/ui/automation/agentRun/creative/partner/AskKeptPill';
import { splitCompareKeyFraction } from '@/ui/canvas/overlay/resultSplitGeometry';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import { BeforePill } from '@/ui/primitives/beforeCompare';
import { CompareGrip, ComparePills } from '@/ui/primitives/compareSplitControls';
import {
  generalImageAreaClipPath,
  generalImageAreaCropFrame,
  generalImageAreaRegionFrame,
  generalImageResultMatchesAreaDocument,
  generalImageResultMatchesScaledDocument,
  generalImageScaledRegionFrame,
  useGeneralImageAreaPreview,
  useGeneralImageKeepProgress,
  useGeneralImageScaledPreview,
  useGeneralImageNativePreview,
} from './generalImageAreaPreview';
import { GeneralImagePhaseGlyph } from './GeneralImagePhaseGlyph';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, type GeneralImagePhotoWorkStep, PILL_DOT, PILL_OF } from './generalImageCanvasResultCopy';
import { askEnergyBehindDraft, askEnergyForKeep, askEnergyForPhotoStep, askEnergyMaskBounds, askEnergyOutlineUrl, askEnergyPillPlace, askEnergyReveal, askEnergyTints } from '@/ui/automation/agentRun/creative/partner/askEnergy';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ENERGY_REST } from '@/ui/primitives/energy';
import { publishEnergyPhotoTone } from '@/ui/automation/agentRun/creative/partner/askEnergyEffects';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { ASK_BARE_CROSS_PATH } from '@/ui/primitives/askSpark';
import { BUTTON_ICON_MINI, BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { MOTION_EASE, MOTION_MS, playLoop, usePresence } from '@/ui/primitives/motion';

const draftPresenters = new Set<object>();
const REVEAL_WIPE_FALLBACK_MS = 480;
const KEEP_PROGRESS_DELAY_MS = 300;
// The result bar's own quiet button (AskResultBar's Before and Discard): filled only while the loupe is open.
const LOUPE_TOGGLE_CLASS = 'btn btn-ghost focus-ring ask-focus-ring mo-press inline-flex h-8 min-w-8 items-center justify-center whitespace-nowrap rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary aria-pressed:bg-accent-surface-strong aria-pressed:text-primary [@media(pointer:coarse)]:min-w-11';

// Progress and the result overlap while checking; either one keeps ordinary canvas suggestions out of the way.
function useDraftPresence(presented: boolean): void {
  useLayoutEffect(() => {
    if (!presented) return undefined;
    const owner = {};
    draftPresenters.add(owner);
    publishCanvasDraftPresence(true);
    return () => {
      draftPresenters.delete(owner);
      publishCanvasDraftPresence(draftPresenters.size > 0);
    };
  }, [presented]);
}

export interface GeneralImageCanvasReview {
  readonly element: HTMLElement;
  readonly before: boolean;
  readonly holdBefore: (held: boolean) => void;
  /** Closes the open 1:1 loupe; false when it was not open. Escape closes it before Escape can discard the result. */
  readonly closeLoupe?: () => boolean;
}

export interface GeneralImageDraftComparisonControl {
  readonly active: 'local' | 'enhanced';
  readonly localLabel: string;
  readonly enhancedLabel: string;
  readonly enhancedPending?: boolean;
  readonly onSelect: (mode: 'local' | 'enhanced') => void;
}

export interface GeneralImageCheckedAlternative {
  readonly label: string;
  readonly note: string;
  readonly onShow: () => void;
}

/** The engine's own fix for a doubt its check raised: the same action the panel's doubt list offers. */
export interface GeneralImageCanvasRepair {
  /** The fix's own name ("Refine this highlighted area"), carried in the button's accessible name. */
  readonly label: string;
  /** The first repairable finding, the one the button acts on. */
  readonly note: string;
  /** How many repairable findings there are; several show as a count. */
  readonly count: number;
  readonly disabled: boolean;
  readonly onRepair: () => void;
}

export interface GeneralImageCanvasResultProps {
  /** No longer drawn: alternatives are `versions` tiles above the bar. Accepted so older mounts still compile. */
  readonly options?: ReactNode;
  readonly reviewRef?: Ref<GeneralImageCanvasReview | null>;
  readonly candidateId: string;
  readonly framed?: boolean;
  readonly pixels: GeneralImagePixels;
  /** The document the result was made from; the layer shows only over that document. */
  readonly documentId: string;
  readonly sourceCapture?: GeneralImageCapture | null;
  /** The action bar's own Keep label, or null when its conditions do not allow keeping. */
  readonly keepLabel: string | null;
  /** No longer drawn: Keep is always filled, and the words beside the name say when it is checking. */
  readonly keepPrimary?: boolean;
  /** No longer drawn: Keep is always "Keep"; a draft still improving is a version tile with a clock. */
  readonly draftNumber?: number | null;
  /** False when the run ended by Stop (or never finished), so Keep's one ready cue does not claim a finished run. */
  readonly readyCue?: boolean;
  /** No longer drawn: every draft is a `versions` tile, and the photo stays on the one the person chose. */
  readonly checkedAlternative?: GeneralImageCheckedAlternative | null;
  readonly keepDescriptionId?: string;
  readonly busy: boolean;
  /** True while Keep is applying full-size pixels to the document; shows progress on the photo if it exceeds 300 ms. */
  readonly keeping?: boolean;
  readonly advice?: string;
  /** Shown beside Keep when the critic rejected or requested revisions on this candidate; Keep stays available. */
  readonly criticWarning?: string | null;
  /** The engine's fix for its first doubt; offered as the first chip of the refine row above the bar. */
  readonly repair?: GeneralImageCanvasRepair | null;
  readonly keepBlockedReason?: string | null;
  readonly correctionHoldSummary?: string | null;
  readonly correctionBlockedReason?: string | null;
  /** No longer drawn: the local and enhanced drafts are `versions` tiles, each captioned with its own price. */
  readonly draftComparison?: GeneralImageDraftComparisonControl | null;
  /** The settled spend, said at the right end of the result's one line ("$0.13 · 1 try"). */
  readonly settledSpendLabel?: string | null;
  /** Post-verifier outside-pixel guarantee; true ONLY when `generalImageResultScopeSentence` returned `kind === 'locked'`. */
  readonly outsidePreservedVerified?: boolean;
  /** The verified scope line behind the badge; defaults to the marked-area sentence. */
  readonly outsidePreservedTitle?: string;
  /** Source pixels enabling the on-demand 1:1 native Before/After loupe. */
  readonly loupeSource?: GeneralImagePixels | null;
  readonly loupeLocalPixels?: GeneralImagePixels | null;
  readonly loupeEnhancedPixels?: GeneralImagePixels | null;
  /** Notifies the host while the person hovers or focuses Keep so background upgrades stay non-disruptive. */
  readonly onKeepInteractionChange?: (interacting: boolean) => void;
  /** The bar has just come back where the Discarded pill was: Keep and Discard wait a moment. */
  readonly seatHeld?: 'held' | false;
  /** Holds the left-to-right arrival wipe while the person is away so returning plays the reveal. */
  readonly holdReveal?: boolean;
  readonly onKeep: () => void;
  readonly onTryAgain: (reason: string) => void;
  readonly onDiscard: () => void;
  /** Optional normalized (0..10000) doubt highlight pinned over the draft photo. */
  readonly focusedDoubt?: Readonly<{ box: import('@/lib/automation/generalImage/layerProgramTypes').NormRect; note: string }> | null;
  /** Reports the result owning canvas controls; narrow sheets leave those controls in the panel. */
  readonly onPresentedChange?: (candidateId: string | null) => void;
  readonly onSwapPendingChange?: (pending: boolean) => void;
  readonly onDraftDecodeFailed?: (requestedId: string, paintedId: string | null) => void;
  /** Reports the view-only state (Compare, split, loupe) whenever it changes, so a host can restore it after a remount. */
  readonly onViewChange?: (view: GeneralImageCanvasView) => void;
  /** A view to start from; used only when its candidate is the one shown, and then the arrival wipe does not replay. */
  readonly initialView?: GeneralImageCanvasView | null;
  /** What changed, in one line, for the bar's name. */
  readonly resultName?: string | null;
  /**
   * What the engine did and did not do, for the one line above the bar (`generalImageResultLine`). Without it the line
   * is built from `keepBlockedReason`, `criticWarning` and `advice`. Zoom and draft size are this layer's own.
   */
  readonly resultLineInput?: GeneralImageResultLineInput | null;
  /** Stop for a draft the engine is still improving, at the right end of that line. */
  readonly onStop?: () => void;
  /** Every version of this result; with two or more a strip sits above the bar. The Original tile is Before. */
  readonly versions?: GeneralImageCanvasVersions | null;
  /** Enter in the empty request box keeps this result: Keep carries the ↵ cap. */
  readonly enterKeeps?: boolean;
  /** The refine row's Try again, when this result has its own way to make another version (on-device alternatives). */
  readonly onNewTry?: () => void;
  /** False for a result nothing corrects in place: there is no refine row, and the person's next sentence goes on from it. */
  readonly correctable?: boolean;
}

/** The versions strip's input: the panel owns which version is selected (`askVersionsSelection`). */
export interface GeneralImageCanvasVersions {
  readonly original: Readonly<{ thumbnail?: ReactNode; thumbnailUrl?: string | null }>;
  readonly items: readonly AskVersion[];
  readonly selectedId: string | null;
  readonly newIds?: readonly string[];
  readonly onSelect: (id: string) => void;
}

export type LoupeViewMode = 'before' | 'after' | 'local' | 'enhanced';

/** What the person was looking at on the photo: everything Undo of a Discard brings back. */
export type GeneralImageCanvasView = Readonly<{ candidateId: string; comparing: boolean; split: number; loupeOpen: boolean; loupeMode: LoupeViewMode }>;

type LoupeState = Readonly<{ open: boolean; mode: LoupeViewMode }>;
const CLOSED_LOUPE: LoupeState = { open: false, mode: 'after' };
const defaultCanvasView = (candidateId: string): GeneralImageCanvasView => ({ candidateId, comparing: false, split: 0, loupeOpen: false, loupeMode: 'after' });

/** Where a document rectangle sits in the canvas area: the editor viewport's own projection. */
export function generalImageCanvasResultFrame(viewport: Readonly<{ zoom: number; panX: number; panY: number }>, size: Readonly<{ width: number; height: number }>) {
  return { left: viewport.panX, top: viewport.panY, width: size.width * viewport.zoom, height: size.height * viewport.zoom };
}

const useResultUrl = useCandidateImageUrl;

/**
 * Reports a view’s presentation boundary and clears it on unmount. The host decides whether its controls can
 * appear over the current document, so the panel retains a fallback when the canvas cannot own them.
 */
function usePresentedReport<T>(value: T, idle: T, report: ((value: T) => void) | undefined): void {
  const latest = useRef(report);
  latest.current = report;
  useLayoutEffect(() => {
    latest.current?.(value);
    return () => { latest.current?.(idle); };
  }, [idle, value]);
}

/** A result is shown only over the photo it was made from, at the proportions it was captured. */
function resultMatchesDocument(openDocument: Readonly<{ id: string; width: number; height: number }> | null, documentId: string, pixels: Readonly<{ width: number; height: number }>): boolean {
  return openDocument !== null && openDocument.id === documentId
    && Math.abs(openDocument.width * pixels.height - openDocument.height * pixels.width) <= 0.01 * openDocument.width * pixels.height;
}

export type GeneralImageCanvasProgressStep = 'planning' | 'editing' | 'checking' | 'working';

// The progress layer and the result layer are siblings over the photo, and share three facts here rather than through
// the panel: whether the engine is still at work (the result's Keep and its ready cue read it), when a partial or an
// attempt was last on the photo (the result then arrives without the iris, so the edit never seems to undo itself before
// its reveal), and how many times a result has painted (the progress layer lets its last frame go only then).
let liveWorkActive = false;
let liveFrameSeen: Readonly<{ documentId: string; at: number }> | null = null;
let liveResultPaints = 0;
const liveWorkListeners = new Set<() => void>();
const notifyLiveWork = () => { for (const listener of liveWorkListeners) listener(); };
const subscribeLiveWork = (listener: () => void) => { liveWorkListeners.add(listener); return () => { liveWorkListeners.delete(listener); }; };
function publishLiveWorkActive(active: boolean): void {
  if (liveWorkActive === active) return;
  liveWorkActive = active;
  notifyLiveWork();
}
function publishResultPainted(): void {
  liveResultPaints += 1;
  notifyLiveWork();
}
const useLiveWorkActive = () => useSyncExternalStore(subscribeLiveWork, () => liveWorkActive, () => false);
const useResultPaints = () => useSyncExternalStore(subscribeLiveWork, () => liveResultPaints, () => 0);
/** A result arriving within this long of a partial or attempt on the photo continues from it instead of opening the iris. */
const REVEAL_FROM_WINDOW_MS = 2_000;
const revealFromLiveFrame = (documentId: string) => liveFrameSeen !== null && liveFrameSeen.documentId === documentId && Date.now() - liveFrameSeen.at < REVEAL_FROM_WINDOW_MS;

/** An outgoing frame waits this long at most for the next one to load before it fades anyway. */
const CROSSFADE_HOLD_MS = 1_500;
/** Removal timer for a fading frame; the fade itself runs on --motion-slow. */
const CROSSFADE_REMOVE_MS = 300;
const CROSSFADE_STYLE = 'opacity var(--motion-slow) var(--ease-out)';

/** A token's value for the Web Animations API, which cannot read custom properties itself. */
function motionToken(name: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}
const motionMs = (name: string, fallback: number) => Number.parseFloat(motionToken(name, `${String(fallback)}ms`)) || fallback;

interface ProgressFrame {
  /** Changes whenever the picture does; a new key starts a crossfade from the previous one. */
  readonly key: string;
  readonly render: (onLoad: () => void) => ReactNode;
}

/**
 * One picture slot with two layers. The incoming frame mounts underneath; the outgoing one keeps its own element (so its
 * decoded image survives its URL being released) at full strength on top until the incoming one has loaded, or a
 * result has painted when nothing follows it, then fades out. The photo underneath never shows between two frames.
 */
function CrossfadeSlot({ frame, reducedMotion }: Readonly<{ frame: ProgressFrame | null; reducedMotion: boolean }>) {
  const renders = useRef(new Map<string, ProgressFrame['render']>());
  const paints = useResultPaints();
  const [slot, setSlot] = useState<Readonly<{ current: string | null; outgoing: string | null; paintsAt: number; fading: boolean }>>(
    () => ({ current: frame?.key ?? null, outgoing: null, paintsAt: paints, fading: false }));
  const [loaded, setLoaded] = useState<string | null>(null);
  const key = frame?.key ?? null;
  if (frame) renders.current.set(frame.key, frame.render);
  if (slot.current !== key) {
    const outgoing = reducedMotion ? null : slot.current ?? slot.outgoing;
    setSlot({ current: key, outgoing, paintsAt: paints, fading: false });
  }
  for (const known of [...renders.current.keys()]) if (known !== slot.current && known !== slot.outgoing && known !== key) renders.current.delete(known);
  const release = slot.outgoing !== null && !slot.fading && ((key !== null && loaded === key) || paints !== slot.paintsAt);
  useEffect(() => {
    if (release) setSlot(previous => ({ ...previous, fading: true }));
  }, [release]);
  useEffect(() => {
    if (slot.outgoing === null || slot.fading) return undefined;
    const timer = window.setTimeout(() => setSlot(previous => ({ ...previous, fading: true })), CROSSFADE_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [slot.outgoing, slot.fading]);
  useEffect(() => {
    if (!slot.fading) return undefined;
    const timer = window.setTimeout(() => setSlot(previous => ({ ...previous, outgoing: null, fading: false })), CROSSFADE_REMOVE_MS);
    return () => window.clearTimeout(timer);
  }, [slot.fading]);
  const outgoing = slot.outgoing !== null && slot.outgoing !== key ? renders.current.get(slot.outgoing) ?? null : null;
  return <>
    {frame ? <div key={frame.key} className="absolute inset-0">{frame.render(() => setLoaded(frame.key))}</div> : null}
    {outgoing && slot.outgoing ? <div key={slot.outgoing} aria-hidden="true" data-general-image-crossfade-out={slot.fading ? 'fading' : 'holding'} className="absolute inset-0"
      style={{ opacity: slot.fading ? 0 : 1, transition: CROSSFADE_STYLE }}>{outgoing(() => undefined)}</div> : null}
  </>;
}

/** A found region's outline draws itself on, one after another, instead of every box fading in at once. */
function DrawnOutline({ order, reducedMotion }: Readonly<{ order: number; reducedMotion: boolean }>) {
  const group = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const element = group.current;
    if (reducedMotion || !element) return undefined;
    const duration = motionMs('--motion-slow', 240) * 1.5;
    const easing = motionToken('--ease-out', MOTION_EASE.out);
    const animations = [...element.querySelectorAll('rect')].flatMap(rect => typeof rect.animate === 'function'
      ? [rect.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration, delay: order * 60, easing, fill: 'backwards' })] : []);
    return () => { for (const animation of animations) animation.cancel(); };
  }, [order, reducedMotion]);
  return <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
    <g ref={group} fill="none">
      <rect x="0" y="0" width="100%" height="100%" rx="2" pathLength={1} strokeDasharray="1" stroke="rgba(0,0,0,0.65)" strokeWidth={4} vectorEffect="non-scaling-stroke" />
      <rect x="0" y="0" width="100%" height="100%" rx="2" pathLength={1} strokeDasharray="1" stroke="white" strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </g>
  </svg>;
}

/** A removal seed's coverage as the alpha of an RGBA mask, the form the light's outline reads. */
function seedRgba(seed: GeneralImageRemovalSeed): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(seed.width * seed.height * 4);
  for (let index = 0; index < seed.alpha.length; index++) rgba[index * 4 + 3] = seed.alpha[index]!;
  return rgba;
}

/** Partials soften by arrival (ADR 0118): the first is the softest, the third and later are sharp. */
const PARTIAL_BLUR_PX = [8, 4, 0] as const;

export interface GeneralImageCanvasProgressProps {
  readonly step: GeneralImageCanvasProgressStep;
  readonly photoStep?: GeneralImagePhotoWorkStep | null;
  /** The pill's words in place of the step's own, for work that has only one step. */
  readonly workLabel?: string | null;
  readonly timingLabel?: string | null;
  readonly partialPreview?: GeneralImagePartialPreview | null;
  readonly editableMask?: GeneralImagePixels | null;
  /** A Point mark's object outline at the photo's size: the capture ignores the selection then, so this is the mark. */
  readonly markSeed?: GeneralImageRemovalSeed | null;
  /**
   * A keepable draft is already shown on the photo: the attempt and partial layers step aside. While the engine still
   * reports a step, the light stays on the mark at a low level and the pill says the draft is still improving.
   */
  readonly suppressWaitTreatment?: boolean;
  /** The number of the draft on the photo while the engine keeps improving it. */
  readonly draftNumber?: number | null;
  /** The newest attempt, shown over the photo while work continues. */
  readonly latest: Readonly<{ id: string; number: number; pixels: GeneralImagePixels }> | null;
  readonly documentId: string;
  readonly sourceCapture?: GeneralImageCapture | null;
  /** Told whether the progress layer is mounted over the photo. */
  readonly onPresentedChange?: (presented: boolean) => void;
  /**
   * MAGIC1 E2: the regions the worker has reported for this request, in the captured source's pixels, with the size of
   * that source. Each is outlined over the photo where it is; nothing is drawn that the worker did not report.
   */
  readonly regions?: readonly Readonly<{ id: string; bounds: Readonly<{ x: number; y: number; width: number; height: number }> }>[];
  readonly groundingHoldSummary?: string | null;
  readonly groundingPicks?: NonNullable<GeneralImageTaskView['groundingQuestion']>['picks'];
  readonly onPickGrounding?: (pick: number) => void;
  readonly sourceSize?: Readonly<{ width: number; height: number }> | null;
}

/** A region's place inside the photo's frame, as fractions of the source it was found in; null when it cannot be placed. */
export function generalImageRegionFrame(bounds: Readonly<{ x: number; y: number; width: number; height: number }>, source: Readonly<{ width: number; height: number }>) {
  if (!(source.width > 0 && source.height > 0 && bounds.width > 0 && bounds.height > 0)) return null;
  const clamp = (value: number) => Math.min(100, Math.max(0, value));
  const left = clamp(bounds.x / source.width * 100), top = clamp(bounds.y / source.height * 100);
  const right = clamp((bounds.x + bounds.width) / source.width * 100), bottom = clamp((bounds.y + bounds.height) / source.height * 100);
  return right > left && bottom > top ? { left: `${String(left)}%`, top: `${String(top)}%`, width: `${String(right - left)}%`, height: `${String(bottom - top)}%` } : null;
}

const PILL_FALLBACK_SIZE = { width: 240, height: 28 };
type HostBox = Readonly<{ left: number; top: number; width: number; height: number }>;
const sameBox = (a: HostBox | null, b: HostBox | null) => a === b || (a !== null && b !== null && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);
const percent = (value: string) => Number.parseFloat(value) / 100;

/** What the photo pill last said and where it stood, held for its fade-out after the wait ends. */
type PillSnapshot = Readonly<{ step: GeneralImagePhotoWorkStep | null; label: string; trailing: string | null; behind: boolean; centre: number; top: number; edge: string }>;

/**
 * The working treatment, emerging partial previews, latest draft and reported regions stay over the source photo
 * while the panel owns the working controls. This layer changes no document pixels or History.
 */
export function GeneralImageCanvasProgress({
  step,
  photoStep = null,
  workLabel = null,
  timingLabel = null,
  partialPreview = null,
  editableMask = null,
  markSeed = null,
  suppressWaitTreatment = false,
  draftNumber = null,
  latest,
  documentId,
  sourceCapture = null,
  onPresentedChange,
  regions = [],
  sourceSize = null,
  groundingHoldSummary = null,
  groundingPicks = [],
  onPickGrounding,
}: GeneralImageCanvasProgressProps) {
  const groundingDisclosureId = useId();
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const reducedMotion = usePrefersReducedMotion();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const [pillSize, setPillSize] = useState(PILL_FALLBACK_SIZE);
  const [toolbar, setToolbar] = useState<readonly HostBox[]>([]);
  const areaPreview = useGeneralImageAreaPreview(sourceCapture, !suppressWaitTreatment ? latest?.pixels ?? null : null);
  const nativePreview = useGeneralImageNativePreview(sourceCapture, !suppressWaitTreatment ? latest?.pixels ?? null : null, viewport, { width: host?.clientWidth ?? 0, height: host?.clientHeight ?? 0 });
  const partialAreaPreview = useGeneralImageAreaPreview(sourceCapture, !suppressWaitTreatment && partialPreview ? partialPreview.pixels : null);
  const scaledProgressPreview = useGeneralImageScaledPreview(sourceCapture, !suppressWaitTreatment && !areaPreview.areaEdit ? latest?.pixels ?? null : null);
  const fullUrl = useResultUrl(!suppressWaitTreatment && !areaPreview.areaEdit && !sourceCapture?.scaledPhoto?.downscaled ? latest?.pixels ?? null : null);
  const url = areaPreview.areaEdit ? areaPreview.patchUrl : sourceCapture?.scaledPhoto?.downscaled ? scaledProgressPreview.previewUrl : fullUrl;
  const fullPartialUrl = useResultUrl(!suppressWaitTreatment && !partialAreaPreview.areaEdit && partialPreview ? partialPreview.pixels : null);
  const fallbackAreaPartialUrl = useResultUrl(!suppressWaitTreatment && partialAreaPreview.areaEdit && !partialAreaPreview.patchUrl && partialPreview ? partialPreview.pixels : null);
  const partialUrl = partialAreaPreview.areaEdit ? (partialAreaPreview.patchUrl ?? fallbackAreaPartialUrl) : fullPartialUrl;
  const changedMask = useMemo(() => generalImagePartialMask(sourceCapture?.asset ?? null, !suppressWaitTreatment ? partialPreview?.pixels ?? null : null, sourceCapture?.selectionMask ?? editableMask), [sourceCapture, suppressWaitTreatment, partialPreview, editableMask]);
  const changedMaskUrl = useResultUrl(changedMask);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  // The light runs while the engine reports a step, behind a draft too; the light takes its tones from the captured
  // photo, sampled once per capture, never per frame.
  const showWait = photoStep !== null;
  const behindDraft = showWait && suppressWaitTreatment;
  const energyTones = useMemo(() => showWait ? askEnergyTints(sourceCapture?.asset ?? null, Boolean(sourceCapture?.areaEdit)) : null, [showWait, sourceCapture]);
  useEffect(() => publishEnergyPhotoTone(energyTones?.a || null), [energyTones]);
  // The person's own mark, from the first second: the capture's selection, else the request's editable mask. Read once
  // per mask, synchronously, so the light never starts on the photo's frame while an image encodes.
  // A Point mark is not a selection (the engine outlines the object on the whole photo), so its seed is the mark.
  const pixelMask = sourceCapture?.selectionMask ?? editableMask;
  const outlineMask: Readonly<{ width: number; height: number }> | null = pixelMask ?? markSeed;
  const outlineRgba = useMemo(() => !showWait ? null : pixelMask ? decodeGeneralImagePixels(pixelMask) : markSeed ? seedRgba(markSeed) : null, [showWait, pixelMask, markSeed]);
  const shapeOutline = useMemo(() => outlineMask && outlineRgba ? askEnergyOutlineUrl(outlineMask, outlineRgba) : null, [outlineMask, outlineRgba]);
  const markBounds = useMemo(() => outlineMask && outlineRgba ? askEnergyMaskBounds(outlineMask, outlineRgba) : null, [outlineMask, outlineRgba]);
  usePresentedReport(host !== null && openDocument !== null && openDocument.id === documentId, false, onPresentedChange);
  const presented = host !== null && openDocument !== null && openDocument.id === documentId;
  useDraftPresence(presented);
  useLayoutEffect(() => {
    publishLiveWorkActive(presented && showWait);
  }, [presented, showWait]);
  useLayoutEffect(() => () => publishLiveWorkActive(false), []);
  // Measured whenever the pill's words or the view change (the clock does so each second) and whenever a result paints,
  // once now and once after the result's toolbar has placed itself: the pill's size and the toolbar's place.
  const resultPaints = useResultPaints();
  useLayoutEffect(() => {
    const measure = () => {
      const pill = pillRef.current;
      if (pill && pill.offsetWidth > 0) setPillSize(previous => previous.width === pill.offsetWidth && previous.height === pill.offsetHeight ? previous : { width: pill.offsetWidth, height: pill.offsetHeight });
      // The result toolbar and the chips that hang off it.
      const hostRect = host?.getBoundingClientRect();
      const next = host && hostRect ? [...host.querySelectorAll('[data-general-image-canvas-result-bar="true"], [data-general-image-draft-meta="true"], [data-general-image-pill-avoid="true"]')].flatMap(element => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 ? [{ left: rect.left - hostRect.left, top: rect.top - hostRect.top, width: rect.width, height: rect.height }] : [];
      }) : [];
      setToolbar(previous => previous.length === next.length && previous.every((box, index) => sameBox(box, next[index]!)) ? previous : next);
    };
    measure();
    const frame = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(frame);
  }, [host, timingLabel, photoStep, suppressWaitTreatment, draftNumber, viewport, latest, resultPaints, groundingHoldSummary, groundingPicks.length]);
  const photoFrame = presented && openDocument ? generalImageCanvasResultFrame(viewport, openDocument) : null;
  const scaledPhoto = sourceCapture?.scaledPhoto?.downscaled ? sourceCapture.scaledPhoto : null;
  const matchesWholeOrScaled = (candidatePixels: Readonly<{ width: number; height: number }>) => openDocument !== null && (
    (scaledPhoto !== null && generalImageResultMatchesScaledDocument(openDocument, documentId, scaledPhoto, candidatePixels))
    || resultMatchesDocument(openDocument, documentId, candidatePixels)
  );
  const areaFrame = areaPreview.areaEdit ? areaPreview.frameStyle : null;
  const matches = presented && latest !== null && (areaPreview.areaEdit
    ? generalImageResultMatchesAreaDocument(openDocument, documentId, areaPreview.areaEdit, latest.pixels) && areaPreview.frameStyle !== null
    : matchesWholeOrScaled(latest.pixels));
  const drawn = !suppressWaitTreatment && latest !== null && url !== null && matches;
  const partialMatches = presented && partialPreview !== null && (partialAreaPreview.areaEdit
    ? generalImageResultMatchesAreaDocument(openDocument, documentId, partialAreaPreview.areaEdit, partialPreview.pixels) && partialAreaPreview.frameStyle !== null
    : matchesWholeOrScaled(partialPreview.pixels));
  const partialDrawn = !suppressWaitTreatment && partialPreview !== null && partialUrl !== null && partialMatches;
  // Marked each render a frame is on the photo, so a result arriving next continues from it (see revealFromLiveFrame).
  useLayoutEffect(() => { if (drawn || partialDrawn) liveFrameSeen = { documentId, at: Date.now() }; });
  const partialOpacity = partialPreview ? (partialPreview.index === 0 ? 0.84 : partialPreview.index === 1 ? 0.91 : 0.96) : 0;
  const partialBlur = partialPreview ? PARTIAL_BLUR_PX[Math.min(PARTIAL_BLUR_PX.length - 1, Math.max(0, partialPreview.index))] : 0;
  const maskValid = presented && outlineMask !== null && shapeOutline !== null && (sourceCapture?.areaEdit
    ? generalImageResultMatchesAreaDocument(openDocument, documentId, sourceCapture.areaEdit, outlineMask) && areaFrame !== null
    : matchesWholeOrScaled(outlineMask));
  const latestFrame: ProgressFrame | null = drawn ? {
    key: `latest:${latest.id}:${url}`,
    render: onLoad => <>
      <img alt={COPY.attemptAlt(latest.number)} src={url} draggable={false} onLoad={onLoad} className={areaPreview.areaEdit ? 'absolute select-none' : `absolute inset-0 h-full w-full select-none${sourceCapture?.scaledPhoto?.downscaled ? '' : ' checkerboard'}`} style={areaPreview.areaEdit ? areaPreview.frameStyle ?? undefined : undefined} />
      {nativePreview.url && nativePreview.rect && openDocument ? <img data-general-image-native-detail="true" alt="" src={nativePreview.url} draggable={false} className="absolute select-none" style={generalImageAreaCropFrame(nativePreview.rect, openDocument) ?? undefined} /> : null}
    </>,
  } : null;
  const partialFrame: ProgressFrame | null = partialDrawn ? {
    key: `partial:${String(partialPreview.index)}:${partialUrl}:${changedMaskUrl ?? ''}`,
    render: onLoad => <div data-general-image-partial-preview={String(partialPreview.index)} className="absolute inset-0 overflow-hidden">
      <div data-general-image-partial-support={changedMaskUrl ? 'changed' : 'sharp'} className={partialAreaPreview.areaEdit ? 'absolute overflow-hidden' : 'absolute inset-0 overflow-hidden'} style={{
        ...(partialAreaPreview.areaEdit ? partialAreaPreview.frameStyle : {}),
        ...(changedMaskUrl ? { maskImage: `url(${changedMaskUrl})`, WebkitMaskImage: `url(${changedMaskUrl})`, maskSize: '100% 100%', WebkitMaskSize: '100% 100%' } : {}),
      }}>
        <img alt={COPY.partialAlt} src={partialUrl} draggable={false} onLoad={onLoad} data-general-image-partial-blur={String(partialBlur)} className="absolute inset-0 h-full w-full select-none"
          style={{ opacity: partialOpacity, ...(partialBlur > 0 ? { filter: `blur(${String(partialBlur)}px)` } : {}) }} />
      </div>
    </div>,
  } : null;
  // Every step has a pill label (COPY.photoStep), so the pill shows exactly while the wait does.
  const pillPresence = usePresence(showWait, MOTION_MS.exit);
  const lastPill = useRef<PillSnapshot | null>(null);
  if (!presented || !photoFrame || !host || !openDocument) return null;
  const hostW = host.clientWidth;
  const hostH = host.clientHeight;
  // The pill sits on the photo's edge farthest from the mark, inside the part of the photo in view, never on the toolbar.
  const visible = hostW > 0 && hostH > 0 ? (() => {
    const left = Math.max(0, photoFrame.left), top = Math.max(0, photoFrame.top);
    const right = Math.min(hostW, photoFrame.left + photoFrame.width), bottom = Math.min(hostH, photoFrame.top + photoFrame.height);
    return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : photoFrame;
  })() : photoFrame;
  const markBox = maskValid && markBounds ? (() => {
    const base = sourceCapture?.areaEdit && areaFrame ? { left: percent(areaFrame.left), top: percent(areaFrame.top), width: percent(areaFrame.width), height: percent(areaFrame.height) } : { left: 0, top: 0, width: 1, height: 1 };
    const left = photoFrame.left + (base.left + markBounds.left * base.width) * photoFrame.width;
    const top = photoFrame.top + (base.top + markBounds.top * base.height) * photoFrame.height;
    return { left, top, width: (markBounds.right - markBounds.left) * base.width * photoFrame.width, height: (markBounds.bottom - markBounds.top) * base.height * photoFrame.height };
  })() : null;
  const pillPlace = askEnergyPillPlace(markBox, visible, pillSize, toolbar, hostW > 0 && hostH > 0
    ? { minTop: 56, maxTop: hostH - 60 - pillSize.height, minCentre: pillSize.width / 2 + 8, maxCentre: hostW - pillSize.width / 2 - 8 } : null);
  const clock = timingLabel ? timingLabel.split(PILL_OF)[0]!.split(PILL_DOT)[0] ?? null : null;
  const pillLabel = behindDraft
    ? draftNumber !== null ? COPY.attemptLabel(draftNumber) : COPY.photoStepRefining
    : photoStep === 'painting' && latest !== null ? COPY.attemptLabel(latest.number) : photoStep !== null ? workLabel ?? COPY.photoStep[photoStep] : null;
  // The pill stays one exit beat after the wait ends, fading out with its last words and place, so the end of a run
  // does not blink while the light beside it fades.
  // Behind a draft whose bar is on the photo, the bar's own line says it is still improving, with the clock and Stop.
  const barSaysIt = behindDraft && toolbar.length > 0;
  const pillNow = showWait && pillLabel && !barSaysIt ? { step: photoStep, label: pillLabel, trailing: behindDraft ? clock : timingLabel, behind: behindDraft, centre: pillPlace.centre, top: pillPlace.top, edge: pillPlace.edge } : null;
  if (pillNow) lastPill.current = pillNow;
  const pill = pillNow ?? (pillPresence.mounted ? lastPill.current : null);
  const projectRegion = (bounds: Parameters<typeof generalImageRegionFrame>[0]) => areaPreview.areaEdit
    ? generalImageAreaRegionFrame(bounds, areaPreview.areaEdit)
    : scaledPhoto !== null
      ? generalImageScaledRegionFrame(bounds, scaledPhoto)
      : sourceSize !== null && resultMatchesDocument(openDocument, documentId, sourceSize)
        ? generalImageRegionFrame(bounds, sourceSize) : null;
  const outlined = regions.flatMap((region, index) => {
    const frame = projectRegion(region.bounds);
    return frame ? [{ id: region.id, number: index + 1, frame }] : [];
  });
  const picks = sourceSize && onPickGrounding && sourceCapture?.binding.revision === openDocument.revision ? groundingPicks.flatMap(({ pick, label, box }) => {
    const frame = projectRegion({
      x: box.left * sourceSize.width / 10_000,
      y: box.top * sourceSize.height / 10_000,
      width: (box.right - box.left) * sourceSize.width / 10_000,
      height: (box.bottom - box.top) * sourceSize.height / 10_000,
    });
    return frame ? [{ pick, label, frame }] : [];
  }) : [];
  // z-[9]: over a draft already on the photo (z-[8]), so its light and pill stay in view; under the result toolbar.
  return createPortal(<section aria-label={COPY.progressRegion} data-general-image-canvas-progress={step} className="pointer-events-none absolute inset-0 z-[9] overflow-hidden">
    {/* Two slots, each crossfading its own pictures: the attempt, and the partial over it. */}
    <div data-general-image-latest-slot="true" className="absolute" style={photoFrame}><CrossfadeSlot frame={latestFrame} reducedMotion={reducedMotion} /></div>
    {/* The attempt's own badge only when the pill is not already naming the draft's state. */}
    {drawn && !(showWait && pillLabel) ? <div aria-hidden="true" className="absolute" style={photoFrame}>
      <span data-general-image-pill-avoid="true" className="floating-material absolute bottom-2 left-2 inline-flex h-6 items-center rounded-full border border-border px-2.5 text-[12px] font-medium text-primary">{step === 'checking' ? COPY.step.checking : COPY.attemptLabel(latest.number)}</span>
    </div> : null}
    <div data-general-image-partial-slot="true" className="absolute overflow-hidden" style={photoFrame}><CrossfadeSlot frame={partialFrame} reducedMotion={reducedMotion} /></div>
    {/* One moving thing on the photo: light on the person's mark, else on the area Ask is working in, else on the photo's
        edge. No colour is laid over the photo. Behind a draft it stays, held low, until the run settles. Mounted at rest
        too, so the light fades when work ends instead of vanishing with its frame. */}
    <div data-general-image-photo-energy={maskValid ? 'mark' : areaFrame ? 'area' : 'photo'} data-general-image-photo-energy-behind={showWait && behindDraft ? 'draft' : undefined} className="absolute" style={photoFrame}>
      <EnergyEdge view={!showWait ? ENERGY_REST : behindDraft ? askEnergyBehindDraft(photoStep) : askEnergyForPhotoStep(photoStep)} tints={energyTones} on={maskValid || areaFrame ? 'area' : 'photo'}
        outline={maskValid ? shapeOutline : null} style={sourceCapture?.areaEdit && areaFrame ? { inset: 'auto', ...areaFrame } : undefined} />
    </div>
    {/* Above the attempt, so what was found stays in view while an edit is shown. */}
    {outlined.length ? <div data-general-image-canvas-regions={String(outlined.length)} className="absolute" style={photoFrame}>
      {outlined.map(region => <div key={region.id} data-general-image-canvas-region={region.id} className="absolute" style={region.frame}>
        <DrawnOutline order={region.number - 1} reducedMotion={reducedMotion} />
        <span aria-hidden="true" className="absolute left-0 top-0 rounded-br bg-black/70 px-1 text-[11px] font-medium leading-4 text-white">{String(region.number)}</span>
      </div>)}
    </div> : null}
    {picks.length ? <div role="group" aria-label={COPY.groundingPicks} className="absolute" style={photoFrame}>
      {picks.map(({ pick, label, frame }) => <button key={pick} type="button" style={frame}
        className="focus-ring pointer-events-auto absolute rounded-sm border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.75)] hover:border-[var(--ask-action)]"
        aria-label={COPY.groundingPick(pick, label)} aria-describedby={groundingHoldSummary ? groundingDisclosureId : undefined}
        onPointerDown={event => event.stopPropagation()}
        onClick={() => onPickGrounding?.(pick)}>
        <span aria-hidden="true" className="absolute left-0 top-0 rounded-br bg-panel-raised px-1.5 text-[12px] font-medium leading-5 text-primary">{String(pick)}</span>
      </button>)}
    </div> : null}
    {picks.length && groundingHoldSummary ? <div id={groundingDisclosureId} data-general-image-pill-avoid="true" className="absolute bottom-2 left-2 rounded bg-panel-raised p-2">
      <GeneralImagePaidHoldDisclosure entry="question-answer" summary={groundingHoldSummary} />
    </div> : null}
    {pill ? <div ref={pillRef} data-general-image-photo-pill={pill.step ?? undefined} data-general-image-photo-pill-edge={pill.edge} data-general-image-photo-pill-behind={pill.behind ? 'draft' : undefined}
      className={`floating-material pointer-events-none absolute flex min-h-6 w-max min-w-[168px] max-w-[calc(100%-3rem)] items-center gap-2 rounded-full border border-border px-2.5 py-0.5 text-[12px] leading-4 text-primary shadow-xl shadow-black/30 animate-fade-in motion-reduce:animate-none ${pillNow ? '' : 'opacity-0'}`}
      // A floor width with the clock pinned right keeps both ends still as the words and clock change; a new place glides.
      // One transition list, so the move does not drop the exit fade (each duration collapses under reduced motion).
      style={{ left: pill.centre, top: pill.top, transform: 'translateX(-50%)', transition: 'left var(--mo-swap) var(--ease-out), top var(--mo-swap) var(--ease-out), opacity var(--mo-exit) var(--ease-out)' }}>
      {/* The step's own glyph, still: the photo's edge already carries the moving light. */}
      {pill.step ? <GeneralImagePhaseGlyph step={pill.step} status="live" paused={false} still /> : null}
      <span className="text-left font-medium">{pill.label}</span>
      {pill.trailing ? <span className="numeric ml-auto tabular-nums text-secondary">{pill.trailing}</span> : null}
    </div> : null}
  </section>, host);
}

export interface GeneralImageCanvasQuickVersionProps {
  readonly url: string;
  /** The photo, as it was when the quick version was rendered; any later change hides it. */
  readonly documentId: string;
  readonly revision: number;
  readonly label: string;
}

/**
 * The on-device version of an engine request, dimmed over the photo until the engine's first image takes its place.
 * It is display only: it holds no Keep, writes no History and changes no document pixels; the panel removes it as
 * soon as a partial or a result is on the photo, or the request stops.
 */
export function GeneralImageCanvasQuickVersion({ url, documentId, revision, label }: GeneralImageCanvasQuickVersionProps) {
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  const presented = host !== null && openDocument !== null && openDocument.id === documentId && openDocument.revision === revision;
  useDraftPresence(presented);
  if (!presented) return null;
  return createPortal(<section aria-label={label} data-general-image-quick-version="true" className="pointer-events-none absolute inset-0 z-[7] overflow-hidden">
    <div className="absolute" style={generalImageCanvasResultFrame(viewport, openDocument)}>
      <img alt="" src={url} draggable={false} className="absolute inset-0 h-full w-full select-none opacity-75" />
      <span className="absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{label}</span>
    </div>
  </section>, host);
}

function containComparisonKeys(event: KeyboardEvent<HTMLElement>): void {
  if (!event.ctrlKey && !event.metaKey && [' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) event.stopPropagation();
}

interface ResultPicture {
  readonly candidateId: string;
  readonly framed?: boolean;
  readonly pixels: GeneralImagePixels;
  readonly capture: GeneralImageCapture | null;
  readonly slot: 0 | 1;
}

function CanvasResultPicture({ picture, shown, muted, before, split, viewport, bounds, documentSize, frame, onDecoded, onDecodeFailed }: {
  picture: ResultPicture;
  shown: boolean;
  /** The photo's box in the workspace, where the canvas-drawn result is placed. */
  frame: { left: number; top: number; width: number; height: number };
  /** Drawn at reduced emphasis while its keep check is still pending. */
  muted: boolean;
  before: boolean;
  split: number;
  viewport: { zoom: number; panX: number; panY: number };
  bounds: { width: number; height: number };
  documentSize: { width: number; height: number };
  onDecoded: (picture: ResultPicture) => void;
  onDecodeFailed: (picture: ResultPicture) => void;
}) {
  const image = useRef<HTMLImageElement>(null);
  const { pixels } = picture;
  const capture = picture.framed ? null : picture.capture;
  const area = useGeneralImageAreaPreview(capture, pixels);
  const downscaled = capture?.scaledPhoto?.downscaled;
  const scaled = useGeneralImageScaledPreview(capture, area.areaEdit ? null : pixels);
  const fullUrl = useResultUrl(area.areaEdit || downscaled ? null : picture.framed ? pixels : resultImageElementPixels(pixels));
  const url = area.areaEdit ? area.patchUrl : downscaled ? scaled.previewUrl : fullUrl;
  const native = useGeneralImageNativePreview(capture, shown ? pixels : null, viewport, bounds);
  // The shown result is drawn as the canvas draws the kept photo; the image element stays for its name, for the first
  // picture and as the fallback, and lets go of its decoded pixels once the drawing is up.
  const screenLayers = useResultScreenLayers(shown && !picture.framed, capture, pixels, documentSize, native);
  const [screenKeys, setScreenKeys] = useState<readonly string[] | null>(null);
  const onScreenShown = useCallback((keys: readonly string[] | null) => setScreenKeys(keys), []);
  const drawnOnScreen = shown && screenKeys !== null && screenLayers !== null;
  // The sharp image element stays until the canvas really shows that same patch; a patch that fails keeps it.
  const nativeDrawn = drawnOnScreen && native.url !== null && screenKeys.includes(nativeLayerKey(native.url));

  useLayoutEffect(() => {
    const element = image.current;
    if (shown || !element || !url) return undefined;
    if (typeof element.decode !== 'function') {
      onDecoded(picture);
      return undefined;
    }
    let current = true;
    void element.decode().then(
      () => { if (current) onDecoded(picture); },
      () => { if (current) onDecodeFailed(picture); },
    );
    return () => { current = false; };
  }, [onDecoded, onDecodeFailed, picture, shown, url]);

  if (!url) return null;
  const clipPath = area.areaEdit
    ? generalImageAreaClipPath(area.areaEdit.cropRect, documentSize.width, split, before)
    : `inset(0 0 0 ${String(before ? 100 : split)}%)`;
  const fade = { opacity: muted ? DRAFT_PENDING_OPACITY : undefined, transition: 'opacity var(--motion-slow) var(--ease-out)' };
  return <>
    <img ref={image} aria-hidden={!shown || undefined} alt={shown ? COPY.resultAlt : ''} src={drawnOnScreen ? undefined : url} draggable={false}
      data-general-image-drawn-on-canvas={drawnOnScreen || undefined}
      className={area.areaEdit ? 'absolute select-none' : `absolute inset-0 h-full w-full select-none${picture.framed ? ' bg-canvas object-contain' : downscaled || drawnOnScreen ? '' : ' checkerboard'}`}
      style={{ ...(area.areaEdit ? area.frameStyle : {}), clipPath, visibility: shown ? undefined : 'hidden', ...fade, ...(drawnOnScreen ? { opacity: 0 } : {}) }} />
    {screenLayers ? <ResultScreenCanvas layers={screenLayers} frame={frame} split={split} before={before} style={fade} onShown={onScreenShown} /> : null}
    {shown && !nativeDrawn && native.url && native.rect ? <img data-general-image-native-detail="true" alt="" src={native.url} draggable={false} className="absolute select-none" style={{ ...generalImageAreaCropFrame(native.rect, documentSize), clipPath: generalImageAreaClipPath(native.rect, documentSize.width, split, before) }} /> : null}
  </>;
}

/**
 * A slow scan line inside the doubt box: transform only, so it costs no layout or paint of the photo. It keeps passing
 * while the engine is fixing that place and pauses in a hidden tab; for a place only being pointed at it passes twice
 * and leaves the still box.
 */
function DoubtScan({ working }: Readonly<{ working: boolean }>) {
  const line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = line.current;
    if (!element || typeof element.animate !== 'function') return undefined;
    const frames = [{ transform: 'translateY(-100%)' }, { transform: 'translateY(0%)' }];
    const animation = working ? playLoop(element, frames) : element.animate(frames, { duration: MOTION_MS.tempo, iterations: DOUBT_LOOK_PASSES, easing: 'linear' });
    return () => animation?.cancel();
  }, [working]);
  return <div ref={line} aria-hidden="true" data-general-image-doubt-scan="true" className="absolute inset-0"
    // Out of the box at rest: the line is seen only while it passes.
    style={{ transform: 'translateY(-100%)', background: 'linear-gradient(to bottom, transparent 80%, color-mix(in srgb, var(--warn) 45%, transparent) 99%, var(--warn) 100%)' }} />;
}
const DOUBT_LOOK_PASSES = 2;

/** How strongly a draft shows while its keep check is pending: present, but not yet the answer. */
const DRAFT_PENDING_OPACITY = 0.82;

const LOUPE_MAX_SIDE_PX = 192;

interface CanvasLoupeUrls {
  readonly width: number;
  readonly height: number;
  readonly beforeUrl: string;
  readonly afterUrl: string;
  readonly localUrl: string | null;
  readonly enhancedUrl: string | null;
  readonly revoke: () => void;
}

function sliceRgbaCrop(
  rgba: Uint8Array,
  srcW: number,
  x0: number,
  y0: number,
  cropW: number,
  cropH: number,
): Uint8Array {
  const out = new Uint8Array(cropW * cropH * 4);
  for (let y = 0; y < cropH; y += 1) {
    const srcStart = ((y0 + y) * srcW + x0) * 4;
    out.set(rgba.subarray(srcStart, srcStart + cropW * 4), y * cropW * 4);
  }
  return out;
}

function encodeLoupePngUrl(rgba: Uint8Array, width: number, height: number): string {
  return URL.createObjectURL(
    new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png({ width, height, data: rgba }))], { type: 'image/png' }),
  );
}

/**
 * Extracts a straight-alpha 1:1 native pixel crop centered on the edited region without touching a 2D canvas.
 * Runs strictly on demand when the person opens the 1:1 loupe.
 */
function buildCanvasLoupeUrls(
  source: GeneralImagePixels,
  candidate: GeneralImagePixels,
  localPixels: GeneralImagePixels | null | undefined,
  enhancedPixels: GeneralImagePixels | null | undefined,
): CanvasLoupeUrls | null {
  const srcBytes = decodeGeneralImagePixels(source);
  const candBytes = decodeGeneralImagePixels(candidate);
  if (!srcBytes || !candBytes) return null;
  const w = Math.min(source.width, candidate.width);
  const h = Math.min(source.height, candidate.height);
  if (w < 1 || h < 1) return null;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  if (source.width === candidate.width && source.height === candidate.height) {
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const off = (y * w + x) * 4;
        if (
          srcBytes[off] !== candBytes[off]
          || srcBytes[off + 1] !== candBytes[off + 1]
          || srcBytes[off + 2] !== candBytes[off + 2]
          || srcBytes[off + 3] !== candBytes[off + 3]
        ) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
  }
  const cx = maxX >= minX ? Math.floor((minX + maxX) / 2) : Math.floor(w / 2);
  const cy = maxY >= minY ? Math.floor((minY + maxY) / 2) : Math.floor(h / 2);
  const cropW = Math.min(LOUPE_MAX_SIDE_PX, w);
  const cropH = Math.min(LOUPE_MAX_SIDE_PX, h);
  const x0 = Math.max(0, Math.min(w - cropW, cx - Math.floor(cropW / 2)));
  const y0 = Math.max(0, Math.min(h - cropH, cy - Math.floor(cropH / 2)));
  const created: string[] = [];
  const makeUrl = (bytes: Uint8Array, srcWidth: number): string => {
    const url = encodeLoupePngUrl(sliceRgbaCrop(bytes, srcWidth, x0, y0, cropW, cropH), cropW, cropH);
    created.push(url);
    return url;
  };
  const beforeUrl = makeUrl(srcBytes, source.width);
  const afterUrl = makeUrl(candBytes, candidate.width);
  const localBytes = localPixels && localPixels.width === source.width && localPixels.height === source.height
    ? decodeGeneralImagePixels(localPixels) : null;
  const enhancedBytes = enhancedPixels && enhancedPixels.width === source.width && enhancedPixels.height === source.height
    ? decodeGeneralImagePixels(enhancedPixels) : null;
  const localUrl = localBytes ? makeUrl(localBytes, localPixels!.width) : null;
  const enhancedUrl = enhancedBytes ? makeUrl(enhancedBytes, enhancedPixels!.width) : null;
  return {
    width: cropW,
    height: cropH,
    beforeUrl,
    afterUrl,
    localUrl,
    enhancedUrl,
    revoke: () => {
      for (const url of created) URL.revokeObjectURL(url);
    },
  };
}

function GeneralImageCanvasLoupe({
  source,
  candidate,
  localPixels,
  enhancedPixels,
  beforeHeld,
  popoverPositionClass,
  closeRef,
  open,
  mode,
  onChange,
}: Readonly<{
  source: GeneralImagePixels;
  candidate: GeneralImagePixels;
  localPixels?: GeneralImagePixels | null;
  enhancedPixels?: GeneralImagePixels | null;
  beforeHeld: boolean;
  popoverPositionClass: string;
  closeRef: MutableRefObject<(() => boolean) | null>;
  /** The owner holds open and mode, so the view it snapshots for Undo is never behind what is on screen. */
  open: boolean;
  mode: LoupeViewMode;
  /** Called inside the event that changes the loupe, never from an effect: a second key may discard before effects run. */
  onChange: (state: LoupeState) => void;
}>) {
  const id = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  // Refs, so two events in one tick each see the change the first one made.
  const openRef = useRef(open);
  openRef.current = open;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const change = (next: LoupeState) => {
    openRef.current = next.open;
    modeRef.current = next.mode;
    changeRef.current(next);
  };
  const setOpen = (next: boolean) => change({ open: next, mode: modeRef.current });
  const setMode = (next: LoupeViewMode) => change({ open: openRef.current, mode: next });
  // The review keys read this when Escape arrives from anywhere in Ask, so the loupe closes before the draft is discarded.
  useEffect(() => {
    const close = () => {
      if (!openRef.current) return false;
      openRef.current = false;
      changeRef.current({ open: false, mode: modeRef.current });
      return true;
    };
    closeRef.current = close;
    return () => { if (closeRef.current === close) closeRef.current = null; };
  }, [closeRef]);
  const [snapshot, setSnapshot] = useState<CanvasLoupeUrls | null>(null);
  const dpr = useEditorStore(state => state.canvasSize.dpr) || 1;
  useEffect(() => {
    if (!open) {
      setSnapshot(null);
      return undefined;
    }
    const built = buildCanvasLoupeUrls(source, candidate, localPixels, enhancedPixels);
    setSnapshot(built);
    return () => { built?.revoke(); };
  }, [open, source, candidate, localPixels, enhancedPixels]);

  const hasSplitModes = Boolean(snapshot?.localUrl && snapshot?.enhancedUrl);
  const modes: readonly LoupeViewMode[] = hasSplitModes ? ['before', 'local', 'enhanced'] : ['before', 'after'];
  const effectiveMode: LoupeViewMode = beforeHeld
    ? 'before'
    : (modes.includes(mode) ? mode : (hasSplitModes ? 'enhanced' : 'after'));
  const currentUrl = !snapshot
    ? null
    : effectiveMode === 'before'
      ? snapshot.beforeUrl
      : effectiveMode === 'local'
        ? (snapshot.localUrl ?? snapshot.afterUrl)
        : effectiveMode === 'enhanced'
          ? (snapshot.enhancedUrl ?? snapshot.afterUrl)
          : snapshot.afterUrl;
  const currentAlt = effectiveMode === 'before'
    ? COPY.loupeBeforeAlt
    : effectiveMode === 'local'
      ? COPY.loupeLocalAlt
      : effectiveMode === 'enhanced'
        ? COPY.loupeEnhancedAlt
        : COPY.loupeAfterAlt;
  const labelForMode = (item: LoupeViewMode) => item === 'before'
    ? COPY.loupeBefore
    : item === 'local'
      ? COPY.loupeLocal
      : item === 'enhanced'
        ? COPY.loupeEnhanced
        : COPY.loupeAfter;

  return <>
    <Tooltip content={COPY.loupeOpen} side="top"><button
      ref={toggleRef}
      type="button"
      data-general-image-loupe-toggle="true"
      className={LOUPE_TOGGLE_CLASS}
      aria-label={COPY.loupeOpen}
      aria-pressed={open}
      aria-controls={id}
      onClick={() => setOpen(!openRef.current)}
      onKeyDown={event => {
        // A click leaves focus here, so Escape from the button belongs to the open loupe, never to Discard.
        if (!openRef.current || event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }}
    >
      {COPY.loupeShort}
    </button></Tooltip>
    {open ? <div
      id={id}
      role="region"
      aria-label={COPY.loupeRegion}
      data-general-image-loupe="true"
      className={`absolute left-1/2 z-[14] grid -translate-x-1/2 gap-2 rounded-floating border border-border bg-panel-raised p-2 shadow-xl max-w-[calc(100vw-2rem)] ${popoverPositionClass}`}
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
          const index = modes.indexOf(effectiveMode);
          const step = event.key === 'ArrowRight' ? 1 : -1;
          setMode(modes[(index + step + modes.length) % modes.length]!);
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div role="group" aria-label={COPY.loupeRegion} className={SEGMENT_TRACK}>
          {modes.map(item => (
            <button
              key={item}
              type="button"
              data-general-image-loupe-mode={item}
              aria-pressed={effectiveMode === item}
              className={BUTTON_SEGMENT}
              onClick={() => setMode(item)}
            >
              {labelForMode(item)}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label={COPY.loupeClose}
          className={BUTTON_ICON_MINI}
          onClick={() => { setOpen(false); toggleRef.current?.focus(); }}
        >
          <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" width={12} height={12} fill="none" stroke="currentColor" strokeWidth={1.25 * 16 / 12} strokeLinecap="round"><path d={ASK_BARE_CROSS_PATH} /></svg>
        </button>
      </div>
      {snapshot && currentUrl ? (
        <div className="flex items-center justify-center overflow-auto rounded bg-inset">
          <img
            data-general-image-loupe-image="true"
            src={currentUrl}
            alt={currentAlt}
            width={snapshot.width}
            height={snapshot.height}
            style={{
              width: Math.max(48, Math.round(snapshot.width / dpr)),
              height: Math.max(48, Math.round(snapshot.height / dpr)),
              maxWidth: 'none',
              imageRendering: 'pixelated',
            }}
          />
        </div>
      ) : (
        <p aria-live="polite" className="text-[11px] leading-4 text-secondary">{COPY.loupeUnavailable}</p>
      )}
    </div> : null}
  </>;
}

/**
 * The result covers the source photo until Before is held or Compare clips it. The layer changes no document
 * pixels or History; Keep delegates to the same checked publication used by the panel.
 */
export function GeneralImageCanvasResult({ correctable = true, reviewRef, candidateId, framed, pixels, documentId, sourceCapture = null, keepLabel, readyCue = true, busy, keeping = false, seatHeld = false, advice, criticWarning = null, repair = null, keepBlockedReason, correctionHoldSummary = null, correctionBlockedReason = null, settledSpendLabel = null, outsidePreservedVerified = false, outsidePreservedTitle = PIXEL_LOCK_COPY.zeroOutsideSentence, loupeSource = null, loupeLocalPixels = null, loupeEnhancedPixels = null, onKeepInteractionChange, holdReveal = false, focusedDoubt = null, onKeep, onTryAgain, onDiscard, onPresentedChange, onSwapPendingChange, onDraftDecodeFailed, onViewChange, initialView = null, resultName = null, resultLineInput = null, onStop, versions = null, enterKeeps = false, onNewTry }: GeneralImageCanvasResultProps) {
  // Read once: a seed is for the draft this layer mounts with, never a later one.
  const [seed] = useState(() => initialView && initialView.candidateId === candidateId ? initialView : null);
  const seededFor = useRef(seed?.candidateId ?? null);
  const layerRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLElement | null>(null);
  const closeLoupeRef = useRef<(() => boolean) | null>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0, barWidth: 0, barHeight: 42 });
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const reducedMotion = usePrefersReducedMotion();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [showKeepProgress, setShowKeepProgress] = useState(false);
  const keepProgress = useGeneralImageKeepProgress(showKeepProgress);
  const workActive = useLiveWorkActive();
  // The keep check runs after the draft is on the photo: the light proves on the draft's frame until it answers.
  const keepCheckPending = keepBlockedReason === COPY.checkingKeep;
  const provingDraft = keepCheckPending && !workActive && !keeping;
  const keepTones = useMemo(() => showKeepProgress || provingDraft ? askEnergyTints(sourceCapture?.asset ?? null, Boolean(sourceCapture?.areaEdit)) : null, [showKeepProgress, provingDraft, sourceCapture]);
  const [displayed, setDisplayed] = useState<ResultPicture | null>(null);
  const [failed, setFailed] = useState<ResultPicture | null>(null);
  const [requested, setRequested] = useState<ResultPicture>({ candidateId, framed, pixels, capture: sourceCapture, slot: 0 });
  const isRequestedPicture = (picture: ResultPicture | null) => picture !== null && picture.candidateId === candidateId
    && picture.pixels === pixels && picture.framed === framed && picture.capture === sourceCapture;
  if (!isRequestedPicture(requested)) {
    setRequested(displayed && isRequestedPicture(displayed) ? displayed
      : { candidateId, framed, pixels, capture: sourceCapture, slot: displayed?.slot === 0 ? 1 : 0 });
    setFailed(null);
  }
  const areaEdit = sourceCapture?.areaEdit ?? null;
  const areaFrame = areaEdit ? generalImageAreaCropFrame(areaEdit.cropRect, { width: areaEdit.documentWidth, height: areaEdit.documentHeight }) : null;
  const scaledPhoto = sourceCapture?.scaledPhoto?.downscaled ? sourceCapture.scaledPhoto : null;
  // One compare: the divider on the photo. It rests on the photo's left edge (split 0); a restored view brings its split
  // back only if Compare was open, as the old toggle's view did.
  const [split, setSplit] = useState(seed?.comparing ? seed.split : 0);
  // A live loupe stays open across drafts (the local-to-enhanced upgrade, the filmstrip), as it always did. A loupe restored
  // by Undo is tagged with its seed's draft until that draft paints, so it is never drawn open over another one.
  const [loupe, setLoupe] = useState<LoupeState & Readonly<{ seedFor: string | null }>>(() => seed
    ? { seedFor: seed.candidateId, open: seed.loupeOpen, mode: seed.loupeMode }
    : { seedFor: null, ...CLOSED_LOUPE });
  // The one record of what is on the photo (Compare, split, loupe, and the draft they belong to). Every change writes it
  // inside the event or layout pass that makes it and tells the host at once, so a Discard in the next event snapshots
  // the view as shown. Before the first paint it is the seed's or the defaults.
  // While a new picture decodes over a shown one, the host is told what is visible instead: the incoming draft (the one
  // an Undo remounts), Compare off (its split is hidden, and the paint resets it), and the loupe, which stays on screen.
  const viewChange = useRef(onViewChange);
  viewChange.current = onViewChange;
  const viewRef = useRef<GeneralImageCanvasView>(seed ?? defaultCanvasView(candidateId));
  const swapIncomingRef = useRef<string | null>(null);
  const reportedRef = useRef<GeneralImageCanvasView>(viewRef.current);
  // Kept in a ref: it reads refs only, so the first closure is the only one any effect needs.
  const reportViewRef = useRef(() => {
    const incoming = swapIncomingRef.current;
    const next = incoming === null ? viewRef.current : { ...viewRef.current, candidateId: incoming, comparing: false, split: 0 };
    const previous = reportedRef.current;
    if (next.candidateId === previous.candidateId && next.comparing === previous.comparing && next.split === previous.split
      && next.loupeOpen === previous.loupeOpen && next.loupeMode === previous.loupeMode) return;
    reportedRef.current = next;
    viewChange.current?.(next);
  });
  const updateView = (patch: Partial<GeneralImageCanvasView>) => {
    viewRef.current = { ...viewRef.current, ...patch };
    reportViewRef.current();
  };
  useLayoutEffect(() => { viewChange.current?.(reportedRef.current); }, []);
  const changeLoupe = (next: LoupeState) => {
    setLoupe(previous => previous.open === next.open && previous.mode === next.mode ? previous : { seedFor: previous.seedFor, ...next });
    updateView({ loupeOpen: next.open, loupeMode: next.mode });
  };
  const [beforeHold, setBeforeHold] = useState<'button' | 'shortcut' | null>(null);
  const before = beforeHold !== null;
  // The button can lose focus while H is still held, so only the input that started Before can release it.
  const holdBefore = (input: 'button' | 'shortcut', held: boolean) => {
    if (held) {
      setRevealState('settled');
      setBeforeHold(input);
    } else {
      setBeforeHold(current => current === input ? null : current);
    }
  };
  // The bar's Before is a toggle as well as a peek: putting the result back ends Before whichever input began it.
  const showBefore = (showing: boolean) => {
    if (showing) holdBefore('button', true);
    else setBeforeHold(null);
  };
  // Keep's ready beat: one tick and sheen when the run settles and this draft becomes the one to keep.
  const [keepBeat, setKeepBeat] = useState(0);
  // A partial or an attempt that was just on the photo is where the draft continues from: no iris, so the edit never
  // seems to undo itself before its reveal; the progress layer crossfades its last frame away over the draft.
  const [revealFrom] = useState(() => !seed && !holdReveal && revealFromLiveFrame(documentId) ? 'live' : null);
  const [revealState, setRevealState] = useState<'waiting-return' | 'wiping' | 'settled'>(() => seed ? 'settled' : holdReveal ? 'waiting-return' : reducedMotion || revealFrom ? 'settled' : 'wiping');
  const revealedId = useRef<string | null>(seed?.candidateId ?? null);
  const [controlsOnPhoto, setControlsOnPhoto] = useState(() => typeof window.matchMedia !== 'function' || window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia('(min-width: 1024px)');
    const changed = () => { setControlsOnPhoto(media.matches); setBeforeHold(null); };
    changed(); media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  useEffect(() => {
    if (!keeping) {
      setShowKeepProgress(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setShowKeepProgress(true), KEEP_PROGRESS_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [keeping]);
  useLayoutEffect(() => {
    if (!displayed) return;
    // A seeded view survives the seeded draft's first decode; any other picture starts clean, as before.
    const seedPending = seededFor.current;
    seededFor.current = null;
    if (seedPending === displayed.candidateId) {
      // The seed is used: from here on its loupe is a live one.
      setLoupe(previous => previous.seedFor === null ? previous : { ...previous, seedFor: null });
      return;
    }
    setSplit(0);
    setBeforeHold(null);
    if (displayed.candidateId === viewRef.current.candidateId) {
      updateView({ comparing: false, split: 0 });
      return;
    }
    if (seedPending !== null) {
      // Another draft painted before the restored one: the restored view, loupe included, never carries onto it.
      setLoupe({ seedFor: null, ...CLOSED_LOUPE });
      updateView(defaultCanvasView(displayed.candidateId));
      return;
    }
    // A live switch: Compare starts off on the new draft, and an open loupe stays open on it.
    updateView({ candidateId: displayed.candidateId, comparing: false, split: 0 });
  }, [displayed]);
  useLayoutEffect(() => {
    if (!displayed) return undefined;
    if (reducedMotion || (revealedId.current !== null && revealedId.current !== displayed.candidateId)) {
      revealedId.current = displayed.candidateId;
      setRevealState('settled');
      return undefined;
    }
    if (holdReveal && revealedId.current === null) {
      setRevealState('waiting-return');
      return undefined;
    }
    if (revealState === 'waiting-return') {
      setRevealState('wiping');
      return undefined;
    }
    if (revealState !== 'wiping') return undefined;
    revealedId.current = displayed.candidateId;
    const timer = window.setTimeout(() => setRevealState('settled'), REVEAL_WIPE_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [displayed, holdReveal, reducedMotion, revealState]);
  const matches = (picture: ResultPicture) => picture.framed
    ? openDocument !== null && openDocument.id === documentId
    : areaEdit
    ? generalImageResultMatchesAreaDocument(openDocument, documentId, areaEdit, picture.pixels) && areaFrame !== null
    : (scaledPhoto !== null && generalImageResultMatchesScaledDocument(openDocument, documentId, scaledPhoto, picture.pixels))
      || resultMatchesDocument(openDocument, documentId, picture.pixels);
  const shown = displayed && displayed.capture === sourceCapture && matches(displayed) ? displayed : null;
  const canPrepare = host !== null && matches(requested);
  const presented = host !== null && shown !== null;
  const swapPending = (canPrepare || presented) && shown !== requested;
  // The engine's own fix for what its check doubted: the first chip of the refine row, never a second filled button.
  const doubt = repair && repair.count > 0 ? repair : null;
  const shownId = shown?.candidateId ?? null;
  useLayoutEffect(() => { if (shownId !== null) publishResultPainted(); }, [shownId]);
  // One cue when the run settles and this draft becomes the one to keep; never under reduced motion.
  const keepable = keepLabel !== null && !keepBlockedReason;
  const workWasActive = useRef(workActive);
  useEffect(() => {
    const settled = workWasActive.current && !workActive;
    workWasActive.current = workActive;
    if (settled && readyCue && keepable && !reducedMotion) setKeepBeat(beat => beat + 1);
  }, [workActive, keepable, readyCue, reducedMotion]);
  const decodeFailure = useRef(onDraftDecodeFailed);
  decodeFailure.current = onDraftDecodeFailed;
  useLayoutEffect(() => {
    if (failed === requested) decodeFailure.current?.(requested.candidateId, shown?.candidateId ?? null);
  }, [failed, requested, shown]);
  useLayoutEffect(() => {
    if (presented && swapPending) setRevealState('settled');
  }, [presented, swapPending]);
  // Declared after the paint effect above, so a finished swap reports the reset view, not the masked one, last.
  const swapIncoming = presented && swapPending ? requested.candidateId : null;
  useLayoutEffect(() => {
    swapIncomingRef.current = swapIncoming;
    reportViewRef.current();
  }, [swapIncoming]);
  const showControls = presented && controlsOnPhoto;
  const canReview = showControls && !swapPending;
  // A loupe taken off the photo (narrow window, no source) is forgotten, as it always was: it comes back closed.
  const loupeMounted = showControls && loupeSource !== null;
  const loupeOnShown = loupe.seedFor === null || loupe.seedFor === shown?.candidateId;
  const loupeWasMounted = useRef(loupeMounted);
  const closeUnmountedLoupe = useRef(changeLoupe);
  closeUnmountedLoupe.current = changeLoupe;
  useLayoutEffect(() => {
    if (loupeWasMounted.current && !loupeMounted) closeUnmountedLoupe.current(CLOSED_LOUPE);
    loupeWasMounted.current = loupeMounted;
  }, [loupeMounted]);
  // The same rule for a restored loupe: if it is not on the photo when its draft is first presented, it is forgotten.
  const seedLoupeUnshown = useRef(seed?.loupeOpen === true);
  useLayoutEffect(() => {
    if (!seedLoupeUnshown.current || !presented) return;
    seedLoupeUnshown.current = false;
    if (!loupeMounted) closeUnmountedLoupe.current(CLOSED_LOUPE);
  }, [presented, loupeMounted]);
  useImperativeHandle(reviewRef, () => showControls && layerRef.current
    ? { element: layerRef.current, before, holdBefore: held => holdBefore('shortcut', held), closeLoupe: () => closeLoupeRef.current?.() ?? false }
    : null);
  usePresentedReport(showControls ? shown?.candidateId ?? null : null, null, onPresentedChange);
  usePresentedReport(swapPending, false, onSwapPendingChange);
  useDraftPresence(presented);
  useLayoutEffect(() => {
    if (!host || !showControls) return undefined;
    const measure = () => {
      const bar = barRef.current;
      if (!bar) return;
      // The bar never changes height for its status or its stack (AskResultBar floats both), so its own box is the row.
      const next = { width: host.clientWidth, height: host.clientHeight, barWidth: bar.offsetWidth, barHeight: bar.offsetHeight };
      setBounds(previous => Object.keys(next).every(key => next[key as keyof typeof next] === previous[key as keyof typeof next]) ? previous : next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    if (barRef.current) observer.observe(barRef.current);
    return () => observer.disconnect();
  }, [host, showControls]);
  if (!host || !openDocument || (!canPrepare && !shown)) return null;
  const frame = generalImageCanvasResultFrame(viewport, openDocument);
  const isDownscaledDraft = scaledPhoto !== null
    || (areaEdit !== null
      ? areaEdit.requestWidth < areaEdit.cropRect.width || areaEdit.requestHeight < areaEdit.cropRect.height
      : pixels.width < openDocument.width || pixels.height < openDocument.height);
  const reveal = askEnergyReveal(areaFrame, frame);
  const activeSplit = controlsOnPhoto && !swapPending ? split : 0;
  const activeReveal = before || activeSplit > 0 || swapPending || (shown && revealedId.current !== null && revealedId.current !== shown.candidateId) ? 'settled' : revealState;
  const placement = generalImageResultPlacement(frame, bounds, { width: bounds.barWidth, height: bounds.barHeight });
  // Both image elements retain their URLs until the incoming one decodes; only then is the old element removed.
  const pictures = shown ? (swapPending && canPrepare && failed !== requested ? [shown, requested] : [shown])
    : canPrepare && failed !== requested ? [requested] : [];
  // One line at most above the bar. While the keep check runs the bar says "Checking…" beside the name, so the line
  // does not say it again. The draft-resolution note belongs in Keep's tooltip; AskResultBar has no seat for one yet,
  // so it is the line when nothing else needs saying.
  const presentation = generalImageResultPresentation({
    ...(resultLineInput ?? { source: 'engine', criticWarning, advice: advice ?? null }),
    keepBlockedReason: keepCheckPending ? null : keepBlockedReason ?? null,
    isDownscaledDraft,
    zoom: viewport.zoom,
  });
  const line = presentation.line;
  const lineText = line?.text ?? presentation.keepTooltip ?? '';
  const lineStop = line?.stop === true && onStop !== undefined;
  const lineEnd = lineStop || settledSpendLabel || outsidePreservedVerified ? <>
    {lineStop ? <button type="button" data-general-image-line-stop="true" className="btn btn-ghost focus-ring mo-press rounded px-1.5 font-medium text-primary hover:bg-button-fill" onClick={onStop}>{COPY.stop}</button> : null}
    {settledSpendLabel ? <span data-general-image-settled-spend="true" className="numeric">{settledSpendLabel}</span> : null}
    {outsidePreservedVerified ? <Tooltip content={outsidePreservedTitle} side="top"><span data-general-image-zero-outside-badge="true" className="inline-flex items-center gap-1">
      {/* A verified zero is reassurance, not a warning: a neutral word with a check. */}
      <svg aria-hidden="true" data-general-image-zero-outside-check="true" viewBox="0 0 12 12" className="h-3 w-3 shrink-0 text-primary" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.2 5 8.6 9.5 3.6" /></svg>
      {COPY.zeroOutsideBadge}
    </span></Tooltip> : null}
  </> : null;
  const checkLine = lineText || lineEnd ? { text: lineText, ...(lineEnd ? { end: lineEnd } : {}) } : null;
  const status: AskResultBarStatus | null = keeping || (busy && keepable) ? { kind: 'keeping', text: COPY.keeping }
    : keepCheckPending ? { kind: 'checking', text: COPY.checkingStatus } : null;
  // The 1:1 loupe inspects where edited meets untouched pixels at full size: offered only when there is such a seam
  // (a marked or cropped area) or the draft is smaller than the photo.
  const seam = areaEdit !== null || sourceCapture?.selectionMask !== undefined || isDownscaledDraft;
  const loupeGlyph = loupeSource && seam ? <GeneralImageCanvasLoupe
    source={loupeSource}
    candidate={pixels}
    localPixels={loupeLocalPixels}
    enhancedPixels={loupeEnhancedPixels}
    beforeHeld={before}
    popoverPositionClass={placement.top > bounds.height / 2 ? 'bottom-full mb-12' : 'top-full mt-2'}
    closeRef={closeLoupeRef}
    open={loupe.open && loupeOnShown}
    mode={loupeOnShown ? loupe.mode : CLOSED_LOUPE.mode}
    onChange={changeLoupe}
  /> : null;
  // The Original tile is Before: choosing it shows the photo, and choosing a version puts a result back.
  const strip = versions && versions.items.length > 1 ? <AskVersionsStrip original={versions.original} versions={versions.items}
    selectedId={before ? ASK_VERSION_ORIGINAL_ID : versions.selectedId} newIds={versions.newIds ?? []} busy={busy || keeping}
    onPreview={() => undefined}
    onSelect={selectedVersion => {
      if (selectedVersion === ASK_VERSION_ORIGINAL_ID) { showBefore(true); return; }
      showBefore(false);
      if (selectedVersion !== versions.selectedId) versions.onSelect(selectedVersion);
    }} /> : null;
  const notDoneParts = line?.chips.filter(chip => chip.kind === 'try').map(chip => ({ id: chip.id, text: chip.words })) ?? null;
  const refine = !correctable ? null : <GeneralImageRetry busy={busy || swapPending} imageHoldNotice={correctionHoldSummary} blockedReason={correctionBlockedReason}
    onCorrection={onTryAgain} draftKey={shown?.candidateId ?? null} notDoneParts={notDoneParts}
    doubt={doubt ? { note: doubt.note, label: doubt.label, count: doubt.count, disabled: doubt.disabled || swapPending, paid: false } : null}
    {...(doubt ? { onRepair: doubt.onRepair } : {})} {...(onNewTry ? { onTryAgain: onNewTry } : {})} />;
  return createPortal(<section ref={layerRef} aria-label={COPY.region} data-general-image-canvas-result={shown?.candidateId} className="pointer-events-none absolute inset-0 overflow-clip" onPointerDown={event => event.stopPropagation()} onKeyDown={containComparisonKeys} onKeyUp={containComparisonKeys}>
    <div data-general-image-reveal={shown ? activeReveal : undefined} data-general-image-reveal-from={revealFrom ?? undefined} className={shown && activeReveal === 'wiping' ? 'absolute z-[8] energy-reveal' : 'absolute z-[8]'} style={shown && activeReveal === 'waiting-return' ? { ...frame, clipPath: 'inset(0 100% 0 0)' } : shown && activeReveal === 'wiping' ? { ...frame, '--energy-origin': reveal.origin, '--energy-reveal-radius': reveal.radius } as CSSProperties : frame} onAnimationEnd={event => { if (event.target === event.currentTarget) setRevealState('settled'); }}>
      {pictures.map(picture => <CanvasResultPicture key={picture.slot} picture={picture} shown={picture === shown} muted={keepCheckPending && !before}
        before={before && !swapPending} split={activeSplit} viewport={viewport} bounds={bounds} documentSize={openDocument} frame={frame} onDecoded={setDisplayed} onDecodeFailed={setFailed} />)}
      {/* Keep reports a measured fraction, so its light fills and stands still instead of travelling. */}
      {/* Mounted at rest too, so the keep or checking light fades out instead of vanishing. */}
      <EnergyEdge view={showKeepProgress ? askEnergyForKeep(true, keepProgress) : provingDraft && shown && !before ? askEnergyForPhotoStep('checking') : askEnergyForKeep(false, keepProgress)}
        tints={keepTones} on={areaFrame ? 'area' : 'photo'} style={areaFrame ? { inset: 'auto', ...areaFrame } : undefined} />
      {focusedDoubt && !before ? <div
        data-general-image-doubt-focus-box="true"
        role="img"
        aria-label={focusedDoubt.note}
        className="pointer-events-none absolute overflow-hidden rounded-sm border-2 border-dashed border-warn shadow-[0_0_0_2px_rgba(0,0,0,0.75)]"
        style={{
          left: `${String(Math.max(0, Math.min(100, focusedDoubt.box.left / 100)))}%`,
          top: `${String(Math.max(0, Math.min(100, focusedDoubt.box.top / 100)))}%`,
          width: `${String(Math.max(1, Math.min(100, (focusedDoubt.box.right - focusedDoubt.box.left) / 100)))}%`,
          height: `${String(Math.max(1, Math.min(100, (focusedDoubt.box.bottom - focusedDoubt.box.top) / 100)))}%`,
        }}
      >{reducedMotion ? null : <DoubtScan working={resultLineInput?.stillImproving === true} />}</div> : null}
      {/* The frame can start outside the view when zoomed in, so the pill keeps to the part of the photo on screen. */}
      {shown && before && !swapPending ? <BeforePill style={{ left: Math.max(0, -frame.left) + 8, top: Math.max(0, -frame.top) + 8 }} /> : null}
      {canReview && !before ? <ResultDivider split={split} onChange={next => { setRevealState('settled'); setSplit(next); updateView({ comparing: next > 0, split: next }); }} /> : null}
    </div>
    {showKeepProgress ? <div data-general-image-keep-progress="true" className="floating-material pointer-events-none absolute z-[11] flex min-h-6 w-max min-w-[168px] max-w-[calc(100%-3rem)] items-center gap-2 rounded-full border border-border px-2.5 py-0.5 text-[12px] leading-4 text-primary shadow-xl shadow-black/30 animate-fade-in motion-reduce:animate-none" style={{
      left: host.clientWidth > 0 ? Math.min(Math.max(frame.left + frame.width / 2, 120), Math.max(120, host.clientWidth - 120)) : frame.left + frame.width / 2,
      top: host.clientHeight > 0 ? Math.min(Math.max(frame.top + 12, 12), Math.max(12, host.clientHeight - 96)) : frame.top + 12,
      transform: 'translateX(-50%)',
    }}>
      <EnergyMark view={askEnergyForKeep(true, keepProgress)} ask={false} />
      <span className="font-medium">{COPY.keepingOnPhoto}</span>
      {keepProgress !== null && keepProgress > 0 ? <span className="numeric ml-auto tabular-nums text-secondary">{COPY.keepingPercent(keepProgress * 100)}</span> : null}
    </div> : null}
    {/* The device's bar: what changed, Before, Discard, Keep, with versions, corrections and one line stacked beside it.
        Keep, Discard and Before call this layer's own handlers; Keep is refused unless the panel's keep rule allows it. */}
    {showControls ? <AskResultBar label={COPY.bar} name={resultName?.trim() || COPY.resultName} status={status}
      before={{ showing: before, available: true, onChange: showBefore, inspect: loupeGlyph }}
      discard={{ onDiscard, disabled: busy }}
      keep={{ onKeep, canKeep: keepable && !busy && !swapPending, pending: keeping, checking: keepCheckPending, hidden: keepLabel === null, beat: keepBeat, seatHeld,
        ...(onKeepInteractionChange ? { onInteractionChange: onKeepInteractionChange } : {}) }}
      above={refine}
      versions={strip}
      sideRoom={placement.sideRoom}
      stackRoom={placement.stackRoom}
      checkLine={checkLine}
      enterKeeps={enterKeeps}
      stackSide={placement.grow === 'down' ? 'below' : 'above'}
      className="absolute z-[12] w-max max-w-[calc(100%-1rem)]"
      style={placement.grow === 'down' ? { left: placement.left, top: placement.top } : { left: placement.left, bottom: Math.max(0, bounds.height - placement.top - bounds.barHeight) }}
      rootRef={barRef}
      rootProps={{ 'data-general-image-canvas-result-bar': 'true', 'data-general-image-result-grow': placement.grow }} /> : null}
  </section>, host);
}

/**
 * The one compare on the photo: a divider that rests on the photo's left edge and drags (or steps by arrow keys) to show
 * the photo left of it and the result right of it. It only clips the preview; nothing here writes pixels or History, and
 * Undo / Redo pressed on it stay here instead of reaching the editor.
 */
function ResultDivider({ split, onChange }: Readonly<{ split: number; onChange: (split: number) => void }>) {
  const area = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);
  const at = (clientX: number) => {
    const rect = area.current?.getBoundingClientRect();
    return rect && rect.width > 0 ? Math.round(Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * 100) : null;
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging.current !== event.pointerId) return;
    const next = at(event.clientX);
    if (next !== null) onChange(next);
  };
  const end = (event: ReactPointerEvent<HTMLDivElement>) => { if (dragging.current === event.pointerId) dragging.current = null; };
  return <div ref={area} aria-hidden={false} data-general-image-split="true" className="pointer-events-none absolute inset-0">
    {split > 0 ? <>
      <div aria-hidden="true" className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" style={{ left: `${String(split)}%` }} />
      <ComparePills percent={split} before={COPY.before} after={COPY.after} />
    </> : null}
    <div role="slider" tabIndex={0} aria-label={COPY.slider} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={split} aria-valuetext={`${String(split)}%`}
      data-editor-control-shortcuts="true" data-general-image-split-handle="true"
      className="group focus-ring pointer-events-auto absolute top-1/2 grid -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none place-items-center rounded-full"
      style={{ left: `${String(split)}%` }}
      onPointerDown={event => {
        if (event.button > 0) return;
        event.preventDefault();
        dragging.current = event.pointerId;
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* A synthetic pointer has no capture; release still ends the drag. */ }
      }}
      onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onKeyDown={event => {
        if ((event.metaKey || event.ctrlKey) && ['z', 'y'].includes(event.key.toLowerCase())) { event.preventDefault(); return; }
        const next = splitCompareKeyFraction(split / 100, event.key, event.shiftKey);
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        onChange(Math.round(next * 100));
      }}>
      <CompareGrip hook="data-general-image-split-grip" />
    </div>
  </div>;
}

/**
 * The bar's seat after an engine result is judged: "Kept · Undo" or "Discarded · Bring back" on the photo, where the
 * bar stood. The pill is AskKeptPill; this only portals it into the canvas, since the engine's bar has unmounted by then.
 */
export function GeneralImageCanvasSettled({ kind, onUndo, onBringBack, onLeave }: Readonly<{
  kind: 'kept' | 'discarded';
  onUndo?: () => void;
  onBringBack?: () => void;
  onLeave?: () => void;
}>) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  if (!host) return null;
  return createPortal(<div data-automation-workspace-host="true" data-general-image-settled={kind} className="pointer-events-none absolute inset-0 z-[12]">
    <AskKeptPill kind={kind} {...(onUndo ? { onUndo } : {})} {...(onBringBack ? { onBringBack } : {})} {...(onLeave ? { onLeave } : {})} />
  </div>, host);
}
