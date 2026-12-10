import { generalImagePartialMask } from './generalImagePartialMask';
import { generalImageResultPlacement } from './generalImageResultPlacement';
import { GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT } from './generalImagePlainNotes';
import { useCandidateImageUrl } from './useCandidateImageUrl';
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type CSSProperties, type MutableRefObject, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { GeneralImagePaidHoldDisclosure } from './generalImagePaidDisclosure';
import { GeneralImageRetry } from './GeneralImageRetry';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import type { GeneralImageCapture, GeneralImagePartialPreview, GeneralImagePixels, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { useEditorStore } from '@/state/editorStore';
import { ASK_ARIA_KEYS, askKeyTitle } from '@/lib/shell/askKeys';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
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
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, type GeneralImagePhotoWorkStep } from './generalImageCanvasResultCopy';
import { askEnergyForKeep, askEnergyForPhotoStep, askEnergyOutlineUrl, askEnergyReveal, askEnergyTints } from '@/ui/automation/agentRun/creative/partner/askEnergy';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ENERGY_REST } from '@/ui/primitives/energy';
import { EnergyEdge, publishEnergyPhotoTone } from '@/ui/primitives/energyEdge';

const draftPresenters = new Set<object>();
const REVEAL_WIPE_FALLBACK_MS = 480;
const KEEP_PROGRESS_DELAY_MS = 300;
// Read at render, not at module load: Ask's copy module sits in another chunk that may not have initialised yet.
const compactResultClass = (base: string) => base.replace('min-h-11', 'min-h-8').replace('px-3 py-2', 'px-2 py-1') + ' h-8 whitespace-nowrap';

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

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => setReduced(media.matches);
    changed();
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  return reduced;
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

export interface GeneralImageCanvasResultProps {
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
  /** False while the draft's check or a repair round is running, or the check flagged it: Keep stays, without the accent. */
  readonly keepPrimary?: boolean;
  /** Another draft that passed its check, offered as the accent action when the one in view has not. */
  readonly checkedAlternative?: GeneralImageCheckedAlternative | null;
  readonly keepDescriptionId?: string;
  readonly busy: boolean;
  /** True while Keep is applying full-size pixels to the document; shows progress on the photo if it exceeds 300 ms. */
  readonly keeping?: boolean;
  readonly advice?: string;
  /** Shown beside Keep when the critic rejected or requested revisions on this candidate; Keep stays available. */
  readonly criticWarning?: string | null;
  readonly keepBlockedReason?: string | null;
  readonly correctionHoldSummary?: string | null;
  readonly correctionBlockedReason?: string | null;
  /** Non-disruptive Local ($0) | Enhanced ($0.04) version switch when both drafts exist for this turn. */
  readonly draftComparison?: GeneralImageDraftComparisonControl | null;
  /** Compact settled spend counter (for example "$0.04 of $0.50") shown calmly above Keep. */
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

export interface GeneralImageCanvasProgressProps {
  readonly step: GeneralImageCanvasProgressStep;
  readonly photoStep?: GeneralImagePhotoWorkStep | null;
  readonly timingLabel?: string | null;
  readonly partialPreview?: GeneralImagePartialPreview | null;
  readonly editableMask?: GeneralImagePixels | null;
  /** Steps aside the wait treatment once a keepable result is already shown on the photo. */
  readonly suppressWaitTreatment?: boolean;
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

/**
 * The working treatment, emerging partial previews, latest draft and reported regions stay over the source photo
 * while the panel owns the working controls. This layer changes no document pixels or History.
 */
export function GeneralImageCanvasProgress({
  step,
  photoStep = null,
  timingLabel = null,
  partialPreview = null,
  editableMask = null,
  suppressWaitTreatment = false,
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
  const reducedMotion = useReducedMotion();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const areaPreview = useGeneralImageAreaPreview(sourceCapture, !suppressWaitTreatment ? latest?.pixels ?? null : null);
  const nativePreview = useGeneralImageNativePreview(sourceCapture, !suppressWaitTreatment ? latest?.pixels ?? null : null, viewport, { width: host?.clientWidth ?? 0, height: host?.clientHeight ?? 0 });
  const partialAreaPreview = useGeneralImageAreaPreview(sourceCapture, !suppressWaitTreatment && partialPreview ? partialPreview.pixels : null);
  const scaledProgressPreview = useGeneralImageScaledPreview(sourceCapture, !suppressWaitTreatment && !areaPreview.areaEdit ? latest?.pixels ?? null : null);
  const fullUrl = useResultUrl(!suppressWaitTreatment && !areaPreview.areaEdit && !sourceCapture?.scaledPhoto?.downscaled ? latest?.pixels ?? null : null);
  const url = areaPreview.areaEdit ? areaPreview.patchUrl : sourceCapture?.scaledPhoto?.downscaled ? scaledProgressPreview.previewUrl : fullUrl;
  const fullPartialUrl = useResultUrl(!suppressWaitTreatment && !partialAreaPreview.areaEdit && partialPreview ? partialPreview.pixels : null);
  const fallbackAreaPartialUrl = useResultUrl(!suppressWaitTreatment && partialAreaPreview.areaEdit && !partialAreaPreview.patchUrl && partialPreview ? partialPreview.pixels : null);
  const partialUrl = partialAreaPreview.areaEdit ? (partialAreaPreview.patchUrl ?? fallbackAreaPartialUrl) : fullPartialUrl;
  const maskUrl = useResultUrl(!suppressWaitTreatment && editableMask ? editableMask : null);
  const changedMask = useMemo(() => generalImagePartialMask(sourceCapture?.asset ?? null, !suppressWaitTreatment ? partialPreview?.pixels ?? null : null, sourceCapture?.selectionMask ?? editableMask), [sourceCapture, suppressWaitTreatment, partialPreview, editableMask]);
  const changedMaskUrl = useResultUrl(changedMask);
  useEffect(() => { setHost(document.getElementById('canvas-workspace')); }, []);
  // The light takes its tones from the captured photo: sampled once per capture, never per frame.
  const waiting = !suppressWaitTreatment && photoStep !== null;
  const energyTones = useMemo(() => waiting ? askEnergyTints(sourceCapture?.asset ?? null, Boolean(sourceCapture?.areaEdit)) : null, [waiting, sourceCapture]);
  useEffect(() => publishEnergyPhotoTone(energyTones?.a || null), [energyTones]);
  const shapeOutline = useMemo(() => waiting && editableMask ? askEnergyOutlineUrl(editableMask, decodeGeneralImagePixels(editableMask)) : null, [waiting, editableMask]);
  usePresentedReport(host !== null && openDocument !== null && openDocument.id === documentId, false, onPresentedChange);
  const presented = host !== null && openDocument !== null && openDocument.id === documentId;
  useDraftPresence(presented);
  if (!host || openDocument === null || openDocument.id !== documentId) return null;
  const photoFrame = generalImageCanvasResultFrame(viewport, openDocument);
  const scaledPhoto = sourceCapture?.scaledPhoto?.downscaled ? sourceCapture.scaledPhoto : null;
  const matchesWholeOrScaled = (candidatePixels: Readonly<{ width: number; height: number }>) => (
    (scaledPhoto !== null && generalImageResultMatchesScaledDocument(openDocument, documentId, scaledPhoto, candidatePixels))
    || resultMatchesDocument(openDocument, documentId, candidatePixels)
  );
  const matches = latest !== null && (areaPreview.areaEdit
    ? generalImageResultMatchesAreaDocument(openDocument, documentId, areaPreview.areaEdit, latest.pixels) && areaPreview.frameStyle !== null
    : matchesWholeOrScaled(latest.pixels));
  const drawn = !suppressWaitTreatment && latest !== null && url !== null && matches;
  const partialMatches = partialPreview !== null && (partialAreaPreview.areaEdit
    ? generalImageResultMatchesAreaDocument(openDocument, documentId, partialAreaPreview.areaEdit, partialPreview.pixels) && partialAreaPreview.frameStyle !== null
    : matchesWholeOrScaled(partialPreview.pixels));
  const partialDrawn = !suppressWaitTreatment && partialPreview !== null && partialUrl !== null && partialMatches;
  const showWait = !suppressWaitTreatment && photoStep !== null;
  const partialOpacity = partialPreview ? (partialPreview.index === 0 ? 0.84 : partialPreview.index === 1 ? 0.91 : 0.96) : 0;
  const maskValid = editableMask !== null && maskUrl !== null && (areaPreview.areaEdit
    ? generalImageResultMatchesAreaDocument(openDocument, documentId, areaPreview.areaEdit, editableMask) && areaPreview.frameStyle !== null
    : matchesWholeOrScaled(editableMask));
  const hostW = host.clientWidth;
  const hostH = host.clientHeight;
  const rawPillX = photoFrame.left + photoFrame.width / 2;
  const rawPillBottom = photoFrame.top + photoFrame.height - 12;
  const pillX = hostW > 0 ? Math.min(Math.max(rawPillX, 120), Math.max(120, hostW - 120)) : rawPillX;
  const pillY = hostH > 0 ? Math.min(Math.max(rawPillBottom, 64), Math.max(64, hostH - 60)) : rawPillBottom;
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
  return createPortal(<section aria-label={COPY.progressRegion} data-general-image-canvas-progress={step} className="pointer-events-none absolute inset-0 z-[8] overflow-hidden">
    {drawn ? <div className="absolute" style={photoFrame}>
      <img alt={COPY.attemptAlt(latest.number)} src={url} draggable={false} className={areaPreview.areaEdit ? 'absolute select-none' : `absolute inset-0 h-full w-full select-none${sourceCapture?.scaledPhoto?.downscaled ? '' : ' checkerboard'}`} style={areaPreview.areaEdit ? areaPreview.frameStyle ?? undefined : undefined} />
      {nativePreview.url && nativePreview.rect ? <img data-general-image-native-detail="true" alt="" src={nativePreview.url} draggable={false} className="absolute select-none" style={generalImageAreaCropFrame(nativePreview.rect, openDocument!) ?? undefined} /> : null}
      <span aria-hidden="true" className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{step === 'checking' ? COPY.step.checking : COPY.attemptLabel(latest.number)}</span>
    </div> : null}
    {partialDrawn ? <div data-general-image-partial-preview={String(partialPreview.index)} className="absolute overflow-hidden" style={photoFrame}>
      <div data-general-image-partial-support={changedMaskUrl ? 'changed' : 'sharp'} className={partialAreaPreview.areaEdit ? 'absolute overflow-hidden' : 'absolute inset-0 overflow-hidden'} style={{
        ...(partialAreaPreview.areaEdit ? partialAreaPreview.frameStyle : {}),
        ...(changedMaskUrl ? { maskImage: `url(${changedMaskUrl})`, WebkitMaskImage: `url(${changedMaskUrl})`, maskSize: '100% 100%', WebkitMaskSize: '100% 100%' } : {}),
      }}>
        <img alt={COPY.partialAlt} src={partialUrl} draggable={false} className="absolute inset-0 h-full w-full select-none" style={{ opacity: partialOpacity, transition: reducedMotion ? 'none' : 'opacity 300ms cubic-bezier(0.2, 0, 0, 1)' }} />
      </div>
    </div> : null}
    {/* One moving thing on the photo: light outside the frame Ask is working in. No colour is laid over the photo.
        Mounted at rest too, so the light fades when work ends instead of vanishing with its frame. */}
    <div data-general-image-photo-energy={areaPreview.areaEdit && areaPreview.frameStyle ? 'area' : 'photo'} className="absolute" style={photoFrame}>
      {/* A marked shape gets the light on its own outline; without one the light takes the area's frame or the photo's edge. */}
      <EnergyEdge view={showWait ? askEnergyForPhotoStep(photoStep) : ENERGY_REST} tints={energyTones} on={(maskValid && shapeOutline) || (areaPreview.areaEdit && areaPreview.frameStyle) ? 'area' : 'photo'}
        outline={maskValid ? shapeOutline : null} style={areaPreview.areaEdit && areaPreview.frameStyle ? { inset: 'auto', ...areaPreview.frameStyle } : undefined} />
    </div>
    {/* Above the attempt, so what was found stays in view while an edit is shown. */}
    {outlined.length ? <div data-general-image-canvas-regions={String(outlined.length)} className="absolute" style={photoFrame}>
      {outlined.map(region => <div key={region.id} data-general-image-canvas-region={region.id} className="absolute rounded-sm border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)] animate-fade-in motion-reduce:animate-none" style={region.frame}>
        <span aria-hidden="true" className="absolute left-0 top-0 rounded-br bg-black/70 px-1 text-[10px] font-medium leading-4 text-white">{String(region.number)}</span>
      </div>)}
    </div> : null}
    {picks.length ? <div role="group" aria-label={COPY.groundingPicks} className="absolute" style={photoFrame}>
      {picks.map(({ pick, label, frame }) => <button key={pick} type="button" style={frame}
        className="focus-ring pointer-events-auto absolute rounded-sm border-2 border-action-border shadow-[0_0_0_1px_rgba(0,0,0,0.75)] hover:border-action focus-visible:ring-2"
        aria-label={COPY.groundingPick(pick, label)} aria-describedby={groundingHoldSummary ? groundingDisclosureId : undefined}
        onPointerDown={event => event.stopPropagation()}
        onClick={() => onPickGrounding?.(pick)}>
        <span aria-hidden="true" className="absolute left-0 top-0 rounded-br bg-panel-raised px-1.5 text-[12px] font-medium leading-5 text-primary">{String(pick)}</span>
      </button>)}
    </div> : null}
    {picks.length && groundingHoldSummary ? <div id={groundingDisclosureId} className="absolute bottom-2 left-2 rounded bg-panel-raised p-2">
      <GeneralImagePaidHoldDisclosure entry="question-answer" summary={groundingHoldSummary} />
    </div> : null}
    {showWait ? <div data-general-image-photo-pill={photoStep} className="pointer-events-none absolute flex w-max max-w-[calc(100%-3rem)] items-center gap-2 rounded-full border border-border bg-panel-raised px-3.5 py-1.5 text-[12px] leading-4 text-primary shadow-xl" style={{ left: pillX, top: pillY, transform: 'translate(-50%, -100%)' }}>
      <span aria-hidden="true" data-general-image-photo-pill-dot="static" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: 'var(--ask)' }} />
      <span className="font-medium">{COPY.photoStep[photoStep]}</span>
      {timingLabel ? <span className="numeric text-secondary">{timingLabel}</span> : null}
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
  if (!event.ctrlKey && !event.metaKey && [' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) event.stopPropagation();
}

interface ResultPicture {
  readonly candidateId: string;
  readonly framed?: boolean;
  readonly pixels: GeneralImagePixels;
  readonly capture: GeneralImageCapture | null;
  readonly slot: 0 | 1;
}

function CanvasResultPicture({ picture, shown, before, split, viewport, bounds, documentSize, onDecoded, onDecodeFailed }: {
  picture: ResultPicture;
  shown: boolean;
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
  const fullUrl = useResultUrl(area.areaEdit || downscaled ? null : pixels);
  const url = area.areaEdit ? area.patchUrl : downscaled ? scaled.previewUrl : fullUrl;
  const native = useGeneralImageNativePreview(capture, shown ? pixels : null, viewport, bounds);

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
  return <>
    <img ref={image} aria-hidden={!shown || undefined} alt={shown ? COPY.resultAlt : ''} src={url} draggable={false}
      className={area.areaEdit ? 'absolute select-none' : `absolute inset-0 h-full w-full select-none${picture.framed ? ' bg-canvas object-contain' : downscaled ? '' : ' checkerboard'}`}
      style={{ ...(area.areaEdit ? area.frameStyle : {}), clipPath, visibility: shown ? undefined : 'hidden' }} />
    {shown && native.url && native.rect ? <img data-general-image-native-detail="true" alt="" src={native.url} draggable={false} className="absolute select-none" style={{ ...generalImageAreaCropFrame(native.rect, documentSize), clipPath: generalImageAreaClipPath(native.rect, documentSize.width, split, before) }} /> : null}
  </>;
}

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
      className={compactResultClass(ASK_CONTROL_CLASS)}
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
      className={`absolute left-1/2 z-[14] grid -translate-x-1/2 gap-1.5 rounded border border-border bg-panel-raised p-2 shadow-xl max-w-[calc(100vw-2rem)] ${popoverPositionClass}`}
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
        <div role="group" aria-label={COPY.loupeRegion} className="inline-flex items-center gap-1">
          {modes.map(item => (
            <button
              key={item}
              type="button"
              data-general-image-loupe-mode={item}
              aria-pressed={effectiveMode === item}
              className={`focus-ring rounded px-2 py-0.5 text-[11px] leading-4 ${effectiveMode === item ? 'border border-ask bg-ask-muted font-medium text-primary' : 'border border-border bg-panel text-secondary hover:text-primary'}`}
              onClick={() => setMode(item)}
            >
              {labelForMode(item)}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label={COPY.loupeClose}
          className="focus-ring rounded px-1.5 py-0.5 text-[11px] leading-4 text-secondary hover:text-primary"
          onClick={() => { setOpen(false); toggleRef.current?.focus(); }}
        >
          ×
        </button>
      </div>
      {snapshot && currentUrl ? (
        <div className="flex items-center justify-center overflow-auto rounded border border-border bg-panel">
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
export function GeneralImageCanvasResult({ options, reviewRef, candidateId, framed, pixels, documentId, sourceCapture = null, keepLabel, keepPrimary = true, checkedAlternative = null, keepDescriptionId, busy, keeping = false, advice, criticWarning = null, keepBlockedReason, correctionHoldSummary = null, correctionBlockedReason = null, draftComparison = null, settledSpendLabel = null, outsidePreservedVerified = false, outsidePreservedTitle = PIXEL_LOCK_COPY.zeroOutsideSentence, loupeSource = null, loupeLocalPixels = null, loupeEnhancedPixels = null, onKeepInteractionChange, holdReveal = false, focusedDoubt = null, onKeep, onTryAgain, onDiscard, onPresentedChange, onSwapPendingChange, onDraftDecodeFailed, onViewChange, initialView = null }: GeneralImageCanvasResultProps) {
  // Read once: a seed is for the draft this layer mounts with, never a later one.
  const [seed] = useState(() => initialView && initialView.candidateId === candidateId ? initialView : null);
  const seededFor = useRef(seed?.candidateId ?? null);
  const id = useId();
  const layerRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const barRowRef = useRef<HTMLDivElement>(null);
  const closeLoupeRef = useRef<(() => boolean) | null>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const discardButtonRef = useRef<HTMLButtonElement>(null);
  const keepHoverRef = useRef(false);
  const keepFocusRef = useRef(false);
  const keepInteractionCallbackRef = useRef(onKeepInteractionChange);
  keepInteractionCallbackRef.current = onKeepInteractionChange;
  const reportKeepInteraction = () => {
    keepInteractionCallbackRef.current?.(keepHoverRef.current || keepFocusRef.current);
  };
  useEffect(() => () => {
    if (keepHoverRef.current || keepFocusRef.current) {
      keepHoverRef.current = false;
      keepFocusRef.current = false;
      keepInteractionCallbackRef.current?.(false);
    }
  }, []);
  const [bounds, setBounds] = useState({ width: 0, height: 0, barWidth: 0, barHeight: 42 });
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const reducedMotion = useReducedMotion();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [showKeepProgress, setShowKeepProgress] = useState(false);
  const keepProgress = useGeneralImageKeepProgress(showKeepProgress);
  const keepTones = useMemo(() => showKeepProgress ? askEnergyTints(sourceCapture?.asset ?? null, Boolean(sourceCapture?.areaEdit)) : null, [showKeepProgress, sourceCapture]);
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
  const [split, setSplit] = useState(seed?.split ?? 0);
  const [comparing, setComparing] = useState(seed?.comparing ?? false);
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
  const [choosingReason, setChoosingReason] = useState(false);
  const [revealState, setRevealState] = useState<'waiting-return' | 'wiping' | 'settled'>(() => seed ? 'settled' : holdReveal ? 'waiting-return' : reducedMotion ? 'settled' : 'wiping');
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
    setComparing(false);
    setBeforeHold(null);
    setChoosingReason(false);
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
  // One accent at a time: a checked alternative takes it, and an unsettled or flagged draft never holds it.
  const keepAccent = keepPrimary && !criticWarning && !checkedAlternative;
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
      // Placement reads the button row's height only (generalImageResultPlacement), so a status line cannot move the bar.
      const style = getComputedStyle(bar);
      const chrome = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'] as const;
      const rowHeight = barRowRef.current ? barRowRef.current.offsetHeight + chrome.reduce((sum, key) => sum + (parseFloat(style[key]) || 0), 0) : bar.offsetHeight;
      const next = { width: host.clientWidth, height: host.clientHeight, barWidth: bar.offsetWidth, barHeight: rowHeight };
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
  const activeReveal = before || comparing || swapPending || (shown && revealedId.current !== null && revealedId.current !== shown.candidateId) ? 'settled' : revealState;
  const placement = generalImageResultPlacement(frame, bounds, { width: bounds.barWidth, height: bounds.barHeight });
  const activeSplit = comparing && controlsOnPhoto && !swapPending ? split : 0;
  // Both image elements retain their URLs until the incoming one decodes; only then is the old element removed.
  const pictures = shown ? (swapPending && canPrepare && failed !== requested ? [shown, requested] : [shown])
    : canPrepare && failed !== requested ? [requested] : [];
  // What to check, most pressing first: why Keep is held, the engine's own warning, the checked draft, the review's
  // advice, then the draft-resolution label. Only the first two are shown (the panel's budget).
  const checks: { key: string; node: ReactNode }[] = [];
  if (keepBlockedReason) checks.push({ key: 'blocked', node: <p id={`${id}-keep-blocked`} role="status" className="max-w-xl text-[12px] leading-4 text-secondary">{keepBlockedReason}</p> });
  if (criticWarning) checks.push({ key: 'critic', node: <p data-general-image-critic-warning="true" role="status" className="max-w-xl rounded border border-warn-border bg-warn-surface px-2 py-1 text-[12px] leading-4 text-primary">{criticWarning}</p> });
  if (checkedAlternative) checks.push({ key: 'alternative', node: <p className="max-w-xl text-[12px] leading-4 text-secondary">{checkedAlternative.note}</p> });
  if (advice) checks.push({ key: 'advice', node: <p data-general-image-review-advice="true" role="status" className="max-w-xl text-[12px] leading-4 text-secondary">{advice}</p> });
  if (viewport.zoom >= 1 && isDownscaledDraft) checks.push({ key: 'resolution', node: <p data-general-image-draft-resolution="true" className="text-[11px] leading-4 text-secondary">{COPY.draftResolution}</p> });
  // Discard has no tooltip: an open (or still animating out) Radix tooltip spends the first Escape on closing itself,
  // which is the very key its hint names. The key is shown beside the button instead, and described for a screen reader.
  // The key sits next to the button, not in it, so the button's text stays exactly its label for anything that reads it.
  // A click on the key is a click on Discard: it keeps focus on the button (inside the result) and never lands on nothing.
  const discardButton = <span className="inline-flex items-center gap-1">
    <button ref={discardButtonRef} type="button" className={compactResultClass(ASK_CONTROL_CLASS)} disabled={busy} onClick={onDiscard}
      aria-keyshortcuts={ASK_ARIA_KEYS.discard} aria-describedby={`${id}-discard-hint`}>{COPY.discard}</button>
    <kbd aria-hidden="true" data-general-image-discard-key="true" className={`rounded border border-border px-1 font-sans text-[10px] leading-3 text-muted ${busy ? '' : 'cursor-pointer'}`}
      onMouseDown={event => { event.preventDefault(); if (!busy) discardButtonRef.current?.focus(); }}
      onClick={() => { if (!busy) discardButtonRef.current?.click(); }}>Esc</kbd></span>;
  // Shown, the held reason is the first check line, so Keep's description points at it as well as the draft's own line.
  const keepDescribedBy = [keepDescriptionId, keepBlockedReason ? `${id}-keep-blocked` : null].filter(Boolean).join(' ') || undefined;
  const keepButton = keepLabel ? <button type="button" aria-describedby={keepDescribedBy} data-keep-emphasis={keepAccent ? 'primary' : 'plain'} className={compactResultClass(keepAccent ? ASK_PRIMARY_CLASS : ASK_CONTROL_CLASS)} disabled={busy || swapPending || before || !!keepBlockedReason} onClick={onKeep}
    onPointerEnter={() => { keepHoverRef.current = true; reportKeepInteraction(); }}
    onPointerLeave={() => { keepHoverRef.current = false; reportKeepInteraction(); }}
    onFocus={() => { keepFocusRef.current = true; reportKeepInteraction(); }}
    onBlur={() => { keepFocusRef.current = false; reportKeepInteraction(); }}
    aria-keyshortcuts={ASK_ARIA_KEYS.keep}>{busy ? COPY.keeping : keepLabel}</button> : null;
  return createPortal(<section ref={layerRef} aria-label={COPY.region} data-general-image-canvas-result={shown?.candidateId} className="pointer-events-none absolute inset-0 overflow-clip" onPointerDown={event => event.stopPropagation()} onKeyDown={containComparisonKeys} onKeyUp={containComparisonKeys}>
    <div data-general-image-reveal={shown ? activeReveal : undefined} className={shown && activeReveal === 'wiping' ? 'absolute z-[8] energy-reveal' : 'absolute z-[8]'} style={shown && activeReveal === 'waiting-return' ? { ...frame, clipPath: 'inset(0 100% 0 0)' } : shown && activeReveal === 'wiping' ? { ...frame, '--energy-origin': reveal.origin, '--energy-reveal-radius': reveal.radius } as CSSProperties : frame} onAnimationEnd={event => { if (event.target === event.currentTarget) setRevealState('settled'); }}>
      {pictures.map(picture => <CanvasResultPicture key={picture.slot} picture={picture} shown={picture === shown}
        before={before && !swapPending} split={activeSplit} viewport={viewport} bounds={bounds} documentSize={openDocument} onDecoded={setDisplayed} onDecodeFailed={setFailed} />)}
      {/* Keep reports a measured fraction, so its light fills and stands still instead of travelling. */}
      <EnergyEdge view={askEnergyForKeep(showKeepProgress, keepProgress)} tints={keepTones} on={areaFrame ? 'area' : 'photo'} style={areaFrame ? { inset: 'auto', ...areaFrame } : undefined} />
      {focusedDoubt && !before ? <div
        data-general-image-doubt-focus-box="true"
        role="img"
        aria-label={focusedDoubt.note}
            className="pointer-events-none absolute rounded-sm border-2 border-warn shadow-[0_0_0_2px_rgba(0,0,0,0.75)]"
        style={{
          left: `${String(Math.max(0, Math.min(100, focusedDoubt.box.left / 100)))}%`,
          top: `${String(Math.max(0, Math.min(100, focusedDoubt.box.top / 100)))}%`,
          width: `${String(Math.max(1, Math.min(100, (focusedDoubt.box.right - focusedDoubt.box.left) / 100)))}%`,
          height: `${String(Math.max(1, Math.min(100, (focusedDoubt.box.bottom - focusedDoubt.box.top) / 100)))}%`,
        }}
      /> : null}
      {comparing && canReview ? <><div aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" style={{ left: `${String(split)}%` }} />
      <span aria-hidden="true" className="absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.before}</span>
      <span aria-hidden="true" className="absolute right-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">{COPY.after}</span>
      <input aria-label={COPY.slider} id={`${id}-split`} type="range" min={0} max={100} step={1} value={split} className="pointer-events-auto absolute inset-x-0 bottom-0 min-h-11 w-full" onChange={event => { const next = Number(event.target.value); setSplit(next); updateView({ split: next }); }} /></> : null}
    </div>
    {showKeepProgress ? <div data-general-image-keep-progress="true" className="pointer-events-none absolute z-[11] flex w-max max-w-[calc(100%-3rem)] items-center gap-2 rounded-full border border-border bg-panel-raised px-3.5 py-1.5 text-[12px] leading-4 text-primary shadow-xl" style={{
      left: host.clientWidth > 0 ? Math.min(Math.max(frame.left + frame.width / 2, 120), Math.max(120, host.clientWidth - 120)) : frame.left + frame.width / 2,
      top: host.clientHeight > 0 ? Math.min(Math.max(frame.top + 12, 12), Math.max(12, host.clientHeight - 96)) : frame.top + 12,
      transform: 'translateX(-50%)',
    }}>
      <span aria-hidden="true" data-general-image-keep-progress-dot="static" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: 'var(--ask)' }} />
      <span className="font-medium">{COPY.keepingOnPhoto}</span>
      {keepProgress !== null && keepProgress > 0 ? <span className="numeric text-secondary">{COPY.keepingPercent(keepProgress * 100)}</span> : null}
    </div> : null}
    {showControls ? <div ref={barRef} data-general-image-canvas-result-bar="true" data-general-image-result-grow={placement.grow}
      style={placement.grow === 'down' ? { left: placement.left, top: placement.top } : { left: placement.left, bottom: Math.max(0, bounds.height - placement.top - bounds.barHeight) }}
      className={`pointer-events-auto absolute z-[12] flex w-max max-w-[calc(100%-1rem)] gap-1 rounded-floating border border-border bg-panel-raised p-1 shadow-xl flex-col`}>
      {(draftComparison || settledSpendLabel || outsidePreservedVerified) ? (
        <div
          data-general-image-draft-meta="true"
          className={`absolute left-1/2 z-[13] flex w-max max-w-[min(calc(100vw-2rem),42rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-full border border-border bg-panel-raised px-2 py-1 text-[11px] leading-4 text-primary shadow-md ${placement.top < 56 ? 'top-full mt-1.5' : 'bottom-full mb-1.5'}`}
        >
          {draftComparison ? (
            <div
              role="group"
              aria-label={COPY.draftVersionGroup}
              data-general-image-draft-toggle="true"
              className="inline-flex items-center rounded-full border border-border bg-panel p-0.5"
              onKeyDown={event => {
                if (event.ctrlKey || event.metaKey || event.altKey) return;
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                event.stopPropagation();
                const next = draftComparison.active === 'local' ? 'enhanced' : 'local';
                draftComparison.onSelect(next);
                event.currentTarget.querySelector<HTMLButtonElement>(`[data-general-image-draft-choice="${next}"]`)?.focus();
              }}
            >
              <button
                type="button"
                data-general-image-draft-choice="local"
                aria-pressed={draftComparison.active === 'local'}
                disabled={busy}
                className={`focus-ring whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] leading-4 transition-colors ${draftComparison.active === 'local' ? 'bg-ask-muted font-medium text-primary' : 'text-secondary hover:text-primary'}`}
                onClick={() => draftComparison.onSelect('local')}
              >
                {draftComparison.localLabel}
              </button>
              <button
                type="button"
                data-general-image-draft-choice="enhanced"
                aria-pressed={draftComparison.active === 'enhanced'}
                data-general-image-enhanced-pending={draftComparison.enhancedPending ? 'true' : undefined}
                disabled={busy}
                className={`focus-ring whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] leading-4 transition-colors ${draftComparison.active === 'enhanced' ? 'bg-ask-muted font-medium text-primary' : draftComparison.enhancedPending ? 'border border-ask text-primary' : 'text-secondary hover:text-primary'}`}
                onClick={() => draftComparison.onSelect('enhanced')}
              >
                {draftComparison.enhancedLabel}
              </button>
            </div>
          ) : null}
          {settledSpendLabel ? (
            <span data-general-image-settled-spend="true" className="numeric whitespace-nowrap rounded-full border border-border bg-panel px-2 py-0.5 text-[11px] leading-4 text-secondary">
              {settledSpendLabel}
            </span>
          ) : null}
          {outsidePreservedVerified ? (
            <Tooltip content={outsidePreservedTitle} side="top"><span
              data-general-image-zero-outside-badge="true"
              className="whitespace-nowrap rounded-full border border-ask bg-ask-muted px-2 py-0.5 text-[11px] font-medium leading-4 text-primary"
            >
              {COPY.zeroOutsideBadge}
            </span></Tooltip>
          ) : null}
        </div>
      ) : null}
      {/* Read in order: at most two things to check, then the actions. The button row keeps the anchored edge of the bar
          (generalImageResultPlacement), so a check coming or going cannot move it: pinned by its top the checks hang
          under the row, pinned by its lower edge they sit over it. */}
      {checks.length > 0 ? <div data-general-image-result-part="check" className="order-2 grid gap-1">
        {checks.slice(0, GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT).map(line => <div key={line.key} data-general-image-check-line="true" className="contents">{line.node}</div>)}
      </div> : null}
      <div ref={barRowRef} data-general-image-result-part="actions" className={`flex items-center gap-1 ${placement.grow === 'down' ? 'order-1' : 'order-3'}`}>
        <Tooltip content={askKeyTitle(COPY.holdBefore, ASK_ARIA_KEYS.before)} side="top"><button type="button" className={compactResultClass(ASK_CONTROL_CLASS)} aria-label={COPY.holdBefore} aria-pressed={before} aria-keyshortcuts={ASK_ARIA_KEYS.before}
          onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture?.(event.pointerId); holdBefore('button', true); }}
          onPointerUp={() => holdBefore('button', false)} onPointerCancel={() => holdBefore('button', false)} onLostPointerCapture={() => holdBefore('button', false)} onBlur={() => holdBefore('button', false)}
          onKeyDown={event => { if (!event.ctrlKey && !event.metaKey && (event.key === ' ' || event.key === 'Enter')) { event.preventDefault(); holdBefore('button', true); } }}
          onKeyUp={event => { if (!event.ctrlKey && !event.metaKey && (event.key === ' ' || event.key === 'Enter')) { event.preventDefault(); holdBefore('button', false); } }}>{COPY.before}</button></Tooltip>
        <button type="button" className={compactResultClass(ASK_CONTROL_CLASS)} aria-pressed={comparing} onClick={() => { const next = !viewRef.current.comparing; setRevealState('settled'); setComparing(next); setSplit(0); updateView({ comparing: next, split: 0 }); }}>{COPY.compare}</button>
        {loupeSource ? <GeneralImageCanvasLoupe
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
        /> : null}
        {options}
        {/* The row reads from the ways out to the primary action, which is last. */}
        {/* A disabled button takes no pointer or focus, so a span carries Keep's tooltip and the button never remounts when
            it greys out; the reason Keep is held also rides its description (the check line under the row). The span is
            inline-flex, not display: contents, so it has a box the tooltip can be placed against. Discard shows its key
            beside itself, and a hidden line describes it. */}
        {discardButton}<span id={`${id}-discard-hint`} className="sr-only">{askKeyTitle(COPY.discard, 'Esc')}</span>
        <button ref={retryButtonRef} type="button" className={compactResultClass(ASK_CONTROL_CLASS)} aria-expanded={choosingReason} disabled={busy || swapPending} onClick={() => setChoosingReason(value => !value)}>{COPY.tryAgain}</button>
        {keepButton ? <Tooltip content={askKeyTitle(COPY.keep, ASK_ARIA_KEYS.keep)} side="top"><span className="inline-flex">{keepButton}</span></Tooltip> : null}
        {checkedAlternative ? <button type="button" data-general-image-checked-alternative="true" className={compactResultClass(ASK_PRIMARY_CLASS)} disabled={busy || swapPending} onClick={checkedAlternative.onShow}>{checkedAlternative.label}</button> : null}
      </div>
      {choosingReason ? <div className={placement.grow === 'down' ? 'order-3' : 'order-1'} onKeyDown={event => {
        event.stopPropagation();
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        setChoosingReason(false);
        retryButtonRef.current?.focus();
      }}>
        <GeneralImageRetry busy={busy || swapPending} imageHoldNotice={correctionHoldSummary} blockedReason={correctionBlockedReason}
          onCorrection={text => { setChoosingReason(false); onTryAgain(text); }} />
      </div> : null}
    </div> : null}
  </section>, host);
}
