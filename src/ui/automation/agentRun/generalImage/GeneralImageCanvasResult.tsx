import { generalImagePartialMask } from './generalImagePartialMask';
import { generalImageResultPlacement } from './generalImageResultPlacement';
import { useCandidateImageUrl } from './useCandidateImageUrl';
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { GeneralImagePaidHoldDisclosure } from './generalImagePaidDisclosure';
import { GeneralImageRetry } from './GeneralImageRetry';
import type { GeneralImageCapture, GeneralImagePartialPreview, GeneralImagePixels, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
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
}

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
        {showWait && !reducedMotion && changedMaskUrl ? <div aria-hidden="true" data-general-image-photo-sheen="changed" className="engine-photo-sheen absolute inset-0 overflow-hidden"><div className="engine-photo-sheen-band absolute inset-y-0 -inset-x-1/3" /></div> : null}
      </div>
    </div> : null}
    {showWait && !partialDrawn && !reducedMotion ? <div className="absolute overflow-hidden" style={photoFrame}>
      <div aria-hidden="true" data-general-image-photo-sheen={maskValid || areaPreview.areaEdit ? 'masked' : 'full'} className={areaPreview.areaEdit && areaPreview.frameStyle ? 'engine-photo-sheen absolute overflow-hidden' : 'engine-photo-sheen absolute inset-0 overflow-hidden'} style={{
        ...(areaPreview.areaEdit && areaPreview.frameStyle ? areaPreview.frameStyle : {}),
        ...(maskValid ? {
          maskImage: `url(${maskUrl})`,
          WebkitMaskImage: `url(${maskUrl})`,
          maskSize: '100% 100%',
          WebkitMaskSize: '100% 100%',
        } : {}),
      }}>
        <div className="engine-photo-sheen-band absolute inset-y-0 -inset-x-1/3" />
      </div>
    </div> : null}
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
      <span aria-hidden="true" data-general-image-photo-pill-dot={reducedMotion ? 'static' : 'pulse'} className={reducedMotion ? 'h-2 w-2 shrink-0 rounded-full' : 'h-2 w-2 shrink-0 rounded-full animate-pulse'} style={{ backgroundColor: 'var(--ask)' }} />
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

/**
 * The result covers the source photo until Before is held or Compare clips it. The layer changes no document
 * pixels or History; Keep delegates to the same checked publication used by the panel.
 */
export function GeneralImageCanvasResult({ options, reviewRef, candidateId, framed, pixels, documentId, sourceCapture = null, keepLabel, keepDescriptionId, busy, keeping = false, advice, criticWarning = null, keepBlockedReason, correctionHoldSummary = null, correctionBlockedReason = null, holdReveal = false, focusedDoubt = null, onKeep, onTryAgain, onDiscard, onPresentedChange, onSwapPendingChange, onDraftDecodeFailed }: GeneralImageCanvasResultProps) {
  const id = useId();
  const layerRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0, barWidth: 0, barHeight: 42 });
  const viewport = useEditorStore(state => state.viewport);
  const openDocument = useEditorStore(state => state.document);
  const reducedMotion = useReducedMotion();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [showKeepProgress, setShowKeepProgress] = useState(false);
  const keepProgress = useGeneralImageKeepProgress(showKeepProgress);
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
  const [split, setSplit] = useState(0);
  const [comparing, setComparing] = useState(false);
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
  const [revealState, setRevealState] = useState<'waiting-return' | 'wiping' | 'settled'>(() => holdReveal ? 'waiting-return' : reducedMotion ? 'settled' : 'wiping');
  const revealedId = useRef<string | null>(null);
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
    setSplit(0);
    setComparing(false);
    setBeforeHold(null);
    setChoosingReason(false);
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
  const decodeFailure = useRef(onDraftDecodeFailed);
  decodeFailure.current = onDraftDecodeFailed;
  useLayoutEffect(() => {
    if (failed === requested) decodeFailure.current?.(requested.candidateId, shown?.candidateId ?? null);
  }, [failed, requested, shown]);
  useLayoutEffect(() => {
    if (presented && swapPending) setRevealState('settled');
  }, [presented, swapPending]);
  const showControls = presented && controlsOnPhoto;
  const canReview = showControls && !swapPending;
  useImperativeHandle(reviewRef, () => showControls && layerRef.current
    ? { element: layerRef.current, before, holdBefore: held => holdBefore('shortcut', held) }
    : null);
  usePresentedReport(showControls ? shown?.candidateId ?? null : null, null, onPresentedChange);
  usePresentedReport(swapPending, false, onSwapPendingChange);
  useDraftPresence(presented);
  useLayoutEffect(() => {
    if (!host || !showControls) return undefined;
    const measure = () => {
      const bar = barRef.current;
      if (!bar) return;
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
  const activeReveal = before || comparing || swapPending || (shown && revealedId.current !== null && revealedId.current !== shown.candidateId) ? 'settled' : revealState;
  const placement = generalImageResultPlacement(frame, bounds, { width: bounds.barWidth, height: bounds.barHeight });
  const activeSplit = comparing && controlsOnPhoto && !swapPending ? split : 0;
  // Both image elements retain their URLs until the incoming one decodes; only then is the old element removed.
  const pictures = shown ? (swapPending && canPrepare && failed !== requested ? [shown, requested] : [shown])
    : canPrepare && failed !== requested ? [requested] : [];
  return createPortal(<section ref={layerRef} aria-label={COPY.region} data-general-image-canvas-result={shown?.candidateId} className="pointer-events-none absolute inset-0 overflow-clip" onPointerDown={event => event.stopPropagation()} onKeyDown={containComparisonKeys} onKeyUp={containComparisonKeys}>
    <div data-general-image-reveal={shown ? activeReveal : undefined} className={shown && activeReveal === 'wiping' ? 'absolute z-[8] engine-result-reveal' : 'absolute z-[8]'} style={shown && activeReveal === 'waiting-return' ? { ...frame, clipPath: 'inset(0 100% 0 0)' } : frame} onAnimationEnd={() => setRevealState('settled')}>
      {pictures.map(picture => <CanvasResultPicture key={picture.slot} picture={picture} shown={picture === shown}
        before={before && !swapPending} split={activeSplit} viewport={viewport} bounds={bounds} documentSize={openDocument} onDecoded={setDisplayed} onDecodeFailed={setFailed} />)}
      {showKeepProgress && !reducedMotion ? <div aria-hidden="true" data-general-image-keep-sheen="true" className={areaFrame ? 'engine-photo-sheen pointer-events-none absolute overflow-hidden' : 'engine-photo-sheen pointer-events-none absolute inset-0 overflow-hidden'} style={areaFrame ?? undefined}><div className="engine-photo-sheen-band absolute inset-y-0 -inset-x-1/3" /></div> : null}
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
      <input aria-label={COPY.slider} id={`${id}-split`} type="range" min={0} max={100} step={1} value={split} className="pointer-events-auto absolute inset-x-0 bottom-0 min-h-11 w-full" onChange={event => setSplit(Number(event.target.value))} /></> : null}
    </div>
    {showKeepProgress ? <div data-general-image-keep-progress="true" className="pointer-events-none absolute z-[11] flex w-max max-w-[calc(100%-3rem)] items-center gap-2 rounded-full border border-border bg-panel-raised px-3.5 py-1.5 text-[12px] leading-4 text-primary shadow-xl" style={{
      left: host.clientWidth > 0 ? Math.min(Math.max(frame.left + frame.width / 2, 120), Math.max(120, host.clientWidth - 120)) : frame.left + frame.width / 2,
      top: host.clientHeight > 0 ? Math.min(Math.max(frame.top + 12, 12), Math.max(12, host.clientHeight - 96)) : frame.top + 12,
      transform: 'translateX(-50%)',
    }}>
      <span aria-hidden="true" data-general-image-keep-progress-dot={reducedMotion ? 'static' : 'pulse'} className={reducedMotion ? 'h-2 w-2 shrink-0 rounded-full' : 'h-2 w-2 shrink-0 rounded-full animate-pulse'} style={{ backgroundColor: 'var(--ask)' }} />
      <span className="font-medium">{COPY.keepingOnPhoto}</span>
      {keepProgress !== null && keepProgress > 0 ? <span className="numeric text-secondary">{COPY.keepingPercent(keepProgress * 100)}</span> : null}
    </div> : null}
    {showControls ? <div ref={barRef} data-general-image-canvas-result-bar="true" style={placement} className="pointer-events-auto absolute z-[12] grid w-max max-w-[calc(100%-1rem)] gap-1 rounded-floating border border-border bg-panel-raised p-1 shadow-xl">
      <div className="flex items-center gap-1">
        <button type="button" className={compactResultClass(ASK_CONTROL_CLASS)} aria-pressed={before} title={askKeyTitle(COPY.holdBefore, ASK_ARIA_KEYS.before)} aria-keyshortcuts={ASK_ARIA_KEYS.before}
          onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture?.(event.pointerId); holdBefore('button', true); }}
          onPointerUp={() => holdBefore('button', false)} onPointerCancel={() => holdBefore('button', false)} onLostPointerCapture={() => holdBefore('button', false)} onBlur={() => holdBefore('button', false)}
          onKeyDown={event => { if (!event.ctrlKey && !event.metaKey && (event.key === ' ' || event.key === 'Enter')) { event.preventDefault(); holdBefore('button', true); } }}
          onKeyUp={event => { if (!event.ctrlKey && !event.metaKey && (event.key === ' ' || event.key === 'Enter')) { event.preventDefault(); holdBefore('button', false); } }}>{COPY.before}</button>
        <button type="button" className={compactResultClass(ASK_CONTROL_CLASS)} aria-pressed={comparing} onClick={() => { setRevealState('settled'); setComparing(value => !value); setSplit(0); }}>{COPY.compare}</button>
        {keepLabel ? <button type="button" aria-describedby={keepDescriptionId} className={compactResultClass(criticWarning ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS)} disabled={busy || swapPending || before || !!keepBlockedReason} onClick={onKeep}
          title={askKeyTitle(COPY.keep, ASK_ARIA_KEYS.keep)} aria-keyshortcuts={ASK_ARIA_KEYS.keep}>{busy ? COPY.keeping : keepLabel}</button> : null}
        <button ref={retryButtonRef} type="button" className={compactResultClass(ASK_CONTROL_CLASS)} aria-expanded={choosingReason} disabled={busy || swapPending} onClick={() => setChoosingReason(value => !value)}>{COPY.tryAgain}</button>
        <button type="button" className={compactResultClass(ASK_CONTROL_CLASS)} disabled={busy} onClick={onDiscard}
          title={askKeyTitle(COPY.discard, 'Esc')} aria-keyshortcuts={ASK_ARIA_KEYS.discard}>{COPY.discard}</button>
        {options}
      </div>
      {criticWarning ? <p data-general-image-critic-warning="true" role="status" className="max-w-xl rounded border border-warn-border bg-warn-surface px-2 py-1 text-[12px] leading-4 text-primary">{criticWarning}</p> : null}
      {viewport.zoom >= 1 && isDownscaledDraft ? <p data-general-image-draft-resolution="true" className="text-[11px] leading-4 text-secondary">{COPY.draftResolution}</p> : null}
      {advice ? <p data-general-image-review-advice="true" role="status" className="max-w-xl text-[12px] leading-4 text-secondary">{advice}</p> : null}
      {keepBlockedReason ? <p role="status" className="max-w-xl text-[12px] leading-4 text-secondary">{keepBlockedReason}</p> : null}
      {choosingReason ? <div onKeyDown={event => {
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
