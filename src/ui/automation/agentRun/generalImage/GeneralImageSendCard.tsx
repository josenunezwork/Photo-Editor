import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { imageServiceSupportsApprovedReferences } from '@/lib/automation/generalImage/approvedReferences';
import { countMaskAssetAreas } from '@/lib/automation/generalImage/regionOverlay';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageAsset, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { dimensionText } from '@/lib/shell/copyFormat';
import { GeneralImagePreviewImage } from './GeneralImagePreviewImage';
import { imageServiceDisplayName, isPaidApiPlanner, plannerDisplayName } from './generalImageDisplayNames';
import type { GeneralImageProjectReferencePhoto } from './generalImageProjectReferences';
import { GENERAL_IMAGE_SEND_CARD_COPY as COPY, describeGeneralImageSendRecipients } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY as PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY, generalImageModelMoney, generalImageRoutingSummary, generalImageServiceName, generalImageWorkerSummary } from './generalImageSetupCopy';
import { generalImageMoney } from './generalImageMoney';
import { GeneralImagePaidHoldDisclosure, formatSendCardPaidHoldDisclosure } from './generalImagePaidDisclosure';

const THUMBNAIL_MASK_RGB: readonly [number, number, number] = [255, 122, 80];

function formatEditableImageLimit(micros: number): string {
  const clamped = Math.max(0, Math.round(Number.isFinite(micros) ? micros : 0));
  return clamped % 10_000 === 0
    ? (clamped / 1_000_000).toFixed(2)
    : (clamped / 1_000_000).toFixed(3);
}

function parseImageLimitMicros(raw: string): number {
  const cleaned = raw.replace(/[$,\s]/g, '');
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(100_000_000, Math.max(0, Math.round(parsed * 1_000_000)));
}

/** Counts 8-connected marked regions in a feathered float mask, downsampling large photos to stay sub-millisecond. */
export function countFeatheredMaskAreas(mask: Float32Array, width: number, height: number): number {
  if (width <= 0 || height <= 0 || mask.length !== width * height) return 0;
  const maxDim = Math.max(width, height);
  const scale = maxDim > 256 ? 256 / maxDim : 1;
  const sampleW = Math.max(1, Math.round(width * scale));
  const sampleH = Math.max(1, Math.round(height * scale));
  const total = sampleW * sampleH;
  const active = new Uint8Array(total);
  for (let y = 0; y < sampleH; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / sampleH));
    const srcRow = sy * width;
    const dstRow = y * sampleW;
    for (let x = 0; x < sampleW; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / sampleW));
      if (mask[srcRow + sx]! >= 0.25) active[dstRow + x] = 1;
    }
  }
  const visited = new Uint8Array(total);
  const stack = new Int32Array(total);
  let components = 0;
  for (let start = 0; start < total; start += 1) {
    if (!active[start] || visited[start]) continue;
    components += 1;
    visited[start] = 1;
    let top = 0;
    stack[top++] = start;
    while (top > 0) {
      const idx = stack[--top]!;
      const x = idx % sampleW;
      const y = (idx - x) / sampleW;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= sampleH) continue;
        const row = ny * sampleW;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= sampleW) continue;
          const next = row + nx;
          if (!active[next] || visited[next]) continue;
          visited[next] = 1;
          stack[top++] = next;
        }
      }
    }
  }
  return components;
}

/**
 * Renders a display-only translucent overlay PNG matching the card thumbnail's aspect ratio so the marked area
 * sits pixel-aligned over `photoUrl` without modifying or capturing document pixels.
 */
export function renderMarkedAreaThumbnailOverlayUrl(
  mask: Float32Array,
  width: number,
  height: number,
  maxSide = 240,
): string | null {
  if (width < 1 || height < 1 || mask.length !== width * height || typeof document === 'undefined') return null;
  try {
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const thumbW = Math.max(1, Math.round(width * scale));
    const thumbH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = thumbW;
    canvas.height = thumbH;
    const context = canvas.getContext('2d');
    if (!context) return null;
    const weights = new Float32Array(thumbW * thumbH);
    let anyMarked = false;
    for (let y = 0; y < thumbH; y += 1) {
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / thumbH));
      const srcRow = sy * width;
      const dstRow = y * thumbW;
      for (let x = 0; x < thumbW; x += 1) {
        const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / thumbW));
        const w = mask[srcRow + sx]!;
        weights[dstRow + x] = w;
        if (w >= 0.05) anyMarked = true;
      }
    }
    if (!anyMarked) return null;
    const image = context.createImageData(thumbW, thumbH);
    const data = image.data;
    const [r, g, b] = THUMBNAIL_MASK_RGB;
    for (let y = 0; y < thumbH; y += 1) {
      const row = y * thumbW;
      for (let x = 0; x < thumbW; x += 1) {
        const w = weights[row + x]!;
        if (w < 0.05) continue;
        const onEdge = x === 0 || y === 0 || x === thumbW - 1 || y === thumbH - 1
          || weights[row + x - 1]! < 0.05
          || weights[row + x + 1]! < 0.05
          || weights[row - thumbW + x]! < 0.05
          || weights[row + thumbW + x]! < 0.05;
        const idx = (row + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = onEdge ? 235 : Math.min(165, Math.max(48, Math.round(w * 140)));
      }
    }
    context.putImageData(image, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export interface GeneralImageSendCardRegionData {
  readonly areaCount: number;
  readonly detectedCount: number;
  readonly inferredCount: number;
  readonly summary: string;
}

/**
 * Builds the send-card area count and copy from a detected region, mask asset, or Ask feathered mask so marked
 * areas are immediately visible before sending and can be adjusted with Point/Brush.
 */
export function buildGeneralImageSendCardRegionData(input: Readonly<{
  region?: GeneralImageRegionReference | null;
  mask?: GeneralImageAsset | null;
  featheredMask?: Readonly<{ data: Float32Array; width: number; height: number }> | null;
  hasSelection?: boolean;
}>): GeneralImageSendCardRegionData | null {
  const union = input.region?.provenance === 'model' ? input.region.detectionUnion : undefined;
  if (union) {
    const detectedCount = union.detectedCount ?? union.instances;
    const inferredCount = union.inferredCount ?? 0;
    return Object.freeze({
      areaCount: detectedCount + inferredCount,
      detectedCount,
      inferredCount,
      summary: COPY.areasFoundWithInferred(detectedCount, inferredCount),
    });
  }
  if (input.mask) {
    const detectedCount = Math.max(1, countMaskAssetAreas(input.mask));
    return Object.freeze({
      areaCount: detectedCount,
      detectedCount,
      inferredCount: 0,
      summary: COPY.areasFound(detectedCount),
    });
  }
  if (input.featheredMask) {
    const detectedCount = Math.max(1, countFeatheredMaskAreas(input.featheredMask.data, input.featheredMask.width, input.featheredMask.height));
    return Object.freeze({
      areaCount: detectedCount,
      detectedCount,
      inferredCount: 0,
      summary: COPY.areaMarked(detectedCount),
    });
  }
  if (input.region || input.hasSelection) {
    return Object.freeze({
      areaCount: 1,
      detectedCount: 1,
      inferredCount: 0,
      summary: COPY.areasFound(1),
    });
  }
  return null;
}

export interface GeneralImageSendCardReference {
  readonly id: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Local-only data URL thumbnail, or omitted to render directly from `asset` on-device. */
  readonly thumbnailUrl?: string | null;
  readonly asset?: GeneralImageAsset;
  /** Explicit per-request tick to send this reference photo to the paired image service. False by default. */
  readonly sendToImageService: boolean;
}

export interface GeneralImageSendCardProps {
  readonly goal: string;
  /** The paired engine, or null while it is being checked. */
  readonly worker: GeneralImageWorkerStatus | null;
  /** An on-device picture of the open photo; it goes nowhere. Null while none can be drawn. */
  readonly photoUrl: string | null;
  readonly maxModelCostMicros: number;
  /** The disclosed choice that applies when the person uses a Send button. */
  readonly allowImageServices?: boolean;
  readonly onAllowImageServicesChange?: (allowed: boolean) => void;
  readonly maxImageCostMicros?: number;
  readonly onMaxImageCostMicrosChange?: (micros: number) => void;
  /** Minimum image hold required before sending (regional crop hold or worker per-image hold); defaults to the worker's per-image hold. */
  readonly requiredImageHoldMicros?: number;
  /** Regional edits send a focus crop around the marked area first; whole-photo sends remain behind an explicit per-turn click (ADR 0163). */
  readonly regionalCropScope?: boolean;
  /** True when the current image limit came from a remembered tab setup and sits below the required hold. */
  readonly rememberedAllowance?: boolean;
  /** Remaining image-service allowance shown once next to Send ("· $2.00 left"); defaults to `maxImageCostMicros` when positive. */
  readonly remainingImageAllowanceMicros?: number | null;
  readonly paidHoldSummary?: string | null;
  /** Structured marked-area data shown with the overlay so the person can inspect the count and adjust before sending. */
  readonly regionData?: GeneralImageSendCardRegionData | null;
  /** Optional marked-area summary shown with the overlay so the person can correct it before a paid send. */
  readonly regionSummary?: string | null;
  readonly regionOverlayUrl?: string | null;
  /** Display-only translucent overlay aligned to `photoUrl` showing the marked area directly on the card thumbnail. */
  readonly areaOverlayUrl?: string | null;
  readonly hasMarkedArea?: boolean;
  readonly areaToolMode?: 'idle' | 'point' | 'brush';
  readonly areaFinding?: boolean;
  readonly onAdjustArea?: (mode: 'point' | 'brush') => void;
  readonly onClearArea?: () => void;
  /** Attached reference photos for this request; each starts unticked for the image service. */
  readonly references?: readonly GeneralImageSendCardReference[];
  readonly onAddReferenceFile?: (event: ChangeEvent<HTMLInputElement>) => void;
  readonly projectPhotos?: readonly GeneralImageProjectReferencePhoto[];
  readonly projectPhotosLoading?: boolean;
  readonly onOpenProjectPhotos?: () => void;
  readonly onAddProjectReference?: (photoId: string) => void;
  readonly onToggleReferenceImageService?: (referenceId: string, allowed: boolean) => void;
  readonly onRemoveReference?: (referenceId: string) => void;
  readonly canAddMoreReferences?: boolean;
  /** Opt-in local memory of attached reference photos for the current project; never auto-ticks image-service send. */
  readonly canRememberReferencesForProject?: boolean;
  readonly rememberReferencesForProject?: boolean;
  readonly onRememberReferencesForProjectChange?: (remember: boolean) => void;
  /** Capturing or starting after a send button: both buttons wait. */
  readonly sending: boolean;
  /** Why the request cannot start yet, other than the photo the send button captures; null when it can. */
  readonly blockedReason: string | null;
  readonly onSend: (sharePreviews: boolean) => void;
  readonly onMoreOptions: () => void;
}

/**
 * A request carried from Ask is answered by one card, not the setup form. Neither send button is
 * pre-selected; pressing one is the person's own choice about previews and their own start (ADR 0097), and it is the
 * press that captures the photo shown here (ADR 0091). What Start discloses (ADR 0092, ADR 0164) is stated once on the
 * card with plain names from `describeGeneralImageSendRecipients` and in full under What Is Shared; the full form is
 * one step away under More Options.
 */
export function GeneralImageSendCard({ goal, worker, photoUrl, maxModelCostMicros, allowImageServices = false, onAllowImageServicesChange, maxImageCostMicros = 0, onMaxImageCostMicrosChange, requiredImageHoldMicros, regionalCropScope, rememberedAllowance = false, remainingImageAllowanceMicros, paidHoldSummary = null, regionData = null, regionSummary = null, regionOverlayUrl = null, areaOverlayUrl = null, hasMarkedArea = false, areaToolMode = 'idle', areaFinding = false, onAdjustArea, onClearArea, references = [], onAddReferenceFile, projectPhotos = [], projectPhotosLoading = false, onOpenProjectPhotos, onAddProjectReference, onToggleReferenceImageService, onRemoveReference, canAddMoreReferences = true, canRememberReferencesForProject = false, rememberReferencesForProject = false, onRememberReferencesForProjectChange, sending, blockedReason, onSend, onMoreOptions }: GeneralImageSendCardProps) {
  const id = useId();
  const [editingLimit, setEditingLimit] = useState(false);
  const [limitDraft, setLimitDraft] = useState('');
  const [referencePickerOpen, setReferencePickerOpen] = useState(false);
  /** The planner line follows the send the person is about to choose: pointing at or focusing words-only rewords it. */
  const [wordsOnlyChoice, setWordsOnlyChoice] = useState(false);
  const limitInputRef = useRef<HTMLInputElement | null>(null);
  const selectLimitAfterFocusRef = useRef(false);
  useEffect(() => {
    if (editingLimit && selectLimitAfterFocusRef.current) {
      limitInputRef.current?.select();
    }
  }, [editingLimit]);
  const connected = worker !== null && worker.runtime === 'ready' && worker.providerReady;
  const modelMissing = worker !== null && !worker.providerReady;
  const service = worker?.imageService ?? null;
  const rawServiceName = generalImageServiceName(worker);
  const imageServiceActive = Boolean(allowImageServices && service);
  const serviceSupportsReferences = imageServiceSupportsApprovedReferences(service);
  const plannerLabel = plannerDisplayName(worker);
  const serviceLabel = imageServiceDisplayName(service);
  const plannerPaidLimit = worker && isPaidApiPlanner(worker) ? generalImageModelMoney(maxModelCostMicros) : null;
  const approvedReferenceNames = imageServiceActive && serviceSupportsReferences
    ? references.filter(ref => ref.sendToImageService).map(ref => ref.name)
    : [];
  const unapprovedReferenceNames = references
    .filter(ref => !(imageServiceActive && serviceSupportsReferences && ref.sendToImageService))
    .map(ref => ref.name);
  const resolvedRegionSummary = regionData?.summary ?? regionSummary;
  const thumbnailMarked = hasMarkedArea || Boolean(areaOverlayUrl) || Boolean(resolvedRegionSummary);
  const cropFirst = Boolean(regionalCropScope ?? (hasMarkedArea || Boolean(regionData)));
  const recipients = describeGeneralImageSendRecipients({
    plannerLabel,
    plannerPaidLimit,
    imageServiceActive,
    serviceLabel,
    approvedReferenceNames,
    cropFirst,
  });
  const showReferenceSection = Boolean(onAddReferenceFile || onAddProjectReference || references.length > 0);
  const minSingleImageHoldMicros = service?.maxCostMicrosPerCall ?? 0;
  // Honor an explicit regional crop hold (for example $0.15) without raising it back to the full-frame hold.
  const effectiveRequiredHoldMicros = allowImageServices && service
    ? (requiredImageHoldMicros !== undefined ? Math.max(0, requiredImageHoldMicros) : minSingleImageHoldMicros)
    : 0;
  const allowanceTooLow = Boolean(allowImageServices && service && effectiveRequiredHoldMicros > 0 && maxImageCostMicros < effectiveRequiredHoldMicros);
  const disabled = !connected || sending || blockedReason !== null || allowanceTooLow;
  const routing = generalImageRoutingSummary(worker);
  const effectiveRemainingMicros = remainingImageAllowanceMicros !== undefined
    ? remainingImageAllowanceMicros
    : maxImageCostMicros > 0
      ? maxImageCostMicros
      : null;
  const sendCardPaidDisclosure = formatSendCardPaidHoldDisclosure(paidHoldSummary, effectiveRemainingMicros);
  const areaToolHint = areaFinding
    ? ASK_AREA_COPY.findingObject
    : areaToolMode === 'point'
      ? ASK_AREA_COPY.pointHint
      : areaToolMode === 'brush'
        ? ASK_AREA_COPY.brushHint
        : null;
  const areaButtonClass = (active: boolean) => `${ASK_CONTROL_CLASS} min-h-11 ${active ? 'border-ask bg-ask-muted font-medium text-primary' : ''}`;
  const footerRef = useRef<HTMLElement>(null);
  // The card's body scrolls inside the panel while the footer stays sticky flush with the scrollport bottom
  // (`-bottom-3` offsets the panel body's `p-3` bottom padding so scrolled content never peeks underneath).
  return <section tabIndex={-1} aria-label={COPY.region} data-general-image-send-card="true" className="grid min-w-0 grid-cols-1 rounded border border-border bg-panel-raised animate-pop-in">
    <div data-general-image-send-body="true" className="grid min-w-0 grid-cols-1 gap-2.5 p-2.5" onFocusCapture={event => {
      const scrollport = event.currentTarget.closest<HTMLElement>('[data-general-image-body]');
      const footer = footerRef.current;
      if (!scrollport || !footer) return;
      // Native focus scrolling can leave a row inside the scrollport but under the sticky recipient and Send controls.
      const visibleBottom = Math.min(footer.getBoundingClientRect().top, scrollport.getBoundingClientRect().bottom);
      const overlap = event.target.getBoundingClientRect().bottom + 4 - visibleBottom;
      if (overlap > 0) scrollport.scrollTop += overlap;
    }}>
      <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2.5">
        <div
          data-general-image-send-photo-container="true"
          data-general-image-send-photo-marked={thumbnailMarked ? 'true' : undefined}
          className={`relative h-14 w-20 overflow-hidden rounded border ${thumbnailMarked ? 'border-ask' : 'border-border'}`}
        >
          {photoUrl ? <img data-general-image-send-photo="true" src={photoUrl} alt={COPY.photoAlt} className="h-full w-full object-contain" />
            : <div aria-hidden="true" className="h-full w-full border border-dashed border-border" />}
          {areaOverlayUrl ? <img data-general-image-send-photo-overlay="true" src={areaOverlayUrl} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-contain" /> : null}
        </div>
        <p data-general-image-request="ask" className="min-w-0 break-words text-[13px] leading-5 text-primary">{SETUP_COPY.requestQuote(goal)}</p>
      </div>
      {resolvedRegionSummary || onAdjustArea ? <div
        data-general-image-send-mark-area="true"
        data-general-image-send-region={resolvedRegionSummary ? 'true' : undefined}
        data-general-image-send-region-count={regionData ? String(regionData.areaCount) : undefined}
        className="grid gap-2 rounded border border-border bg-panel p-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] font-medium text-primary">{COPY.markArea}</p>
          {resolvedRegionSummary ? <p data-general-image-send-region-summary="true" className="text-[11px] font-medium text-primary">{resolvedRegionSummary}</p> : null}
        </div>
        {!resolvedRegionSummary ? <p className="text-[11px] leading-4 text-secondary">{COPY.markAreaHint}</p> : null}
        {regionOverlayUrl ? <img data-general-image-send-region-overlay="true" src={regionOverlayUrl} alt={resolvedRegionSummary ?? COPY.markArea} className="max-h-32 w-full rounded border border-border object-contain" /> : null}
        {onAdjustArea ? <div className="flex flex-wrap gap-2">
          <button type="button" data-general-image-send-area-tool="point" aria-pressed={areaToolMode === 'point'} className={areaButtonClass(areaToolMode === 'point')} disabled={sending || areaFinding} onClick={() => onAdjustArea('point')}>{ASK_AREA_COPY.pointToolShort}</button>
          <button type="button" data-general-image-send-area-tool="brush" aria-pressed={areaToolMode === 'brush'} className={areaButtonClass(areaToolMode === 'brush')} disabled={sending || areaFinding} onClick={() => onAdjustArea('brush')}>{ASK_AREA_COPY.brushToolShort}</button>
          {hasMarkedArea && onClearArea ? <button type="button" data-general-image-send-area-clear="true" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={sending} onClick={onClearArea}>{ASK_AREA_COPY.removeArea}</button> : null}
        </div> : null}
        {areaToolHint ? <p role="status" data-general-image-send-area-hint="true" className="text-[11px] leading-4 text-secondary">{areaToolHint}</p> : null}
      </div> : null}
      {showReferenceSection ? <div data-general-image-send-references="true" className="grid min-w-0 grid-cols-1 gap-2 rounded border border-border bg-panel p-2">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] font-medium text-primary">{COPY.referencePhotos}</p>
          {onAddReferenceFile || onAddProjectReference ? (
            <button
              type="button"
              data-general-image-send-add-reference="true"
              aria-expanded={referencePickerOpen}
              className={`${ASK_CONTROL_CLASS} min-h-11`}
              disabled={sending || !canAddMoreReferences}
              onClick={() => {
                const next = !referencePickerOpen;
                setReferencePickerOpen(next);
                if (next) onOpenProjectPhotos?.();
              }}
            >
              {COPY.addReferencePhoto}
            </button>
          ) : null}
        </div>
        {referencePickerOpen ? <div data-general-image-send-reference-picker="true" className="grid min-w-0 grid-cols-1 gap-2 rounded border border-border bg-panel-raised p-2">
          {onAddReferenceFile ? (
            <label className={`focus-ring-within min-h-11 w-fit ${ASK_CONTROL_CLASS}`}>
              <span>{COPY.chooseFile}</span>
              <input
                data-general-image-send-reference-file="true"
                className="sr-only"
                type="file"
                accept="image/*"
                disabled={sending || !canAddMoreReferences}
                onChange={event => {
                  setReferencePickerOpen(false);
                  onAddReferenceFile(event);
                }}
              />
            </label>
          ) : null}
          {onAddProjectReference ? <div className="grid min-w-0 grid-cols-1 gap-1.5 border-t border-border pt-2">
            <p className="text-[11px] font-medium text-secondary">{COPY.fromThisProject}</p>
            {projectPhotosLoading ? <p role="status" className="text-[11px] leading-4 text-secondary">{COPY.loadingProjectPhotos}</p> : null}
            {!projectPhotosLoading && projectPhotos.length === 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.noProjectPhotos}</p> : null}
            {!projectPhotosLoading && projectPhotos.length > 0 ? <div className="grid max-h-40 min-w-0 grid-cols-1 gap-1.5 overflow-y-auto">
              {projectPhotos.map(photo => (
                <button
                  key={photo.id}
                  type="button"
                  data-general-image-send-project-photo={photo.id}
                  className="focus-ring flex min-h-11 min-w-0 items-center gap-2 rounded border border-border bg-panel px-2 py-1 text-left text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={sending || !canAddMoreReferences}
                  onClick={() => {
                    setReferencePickerOpen(false);
                    onAddProjectReference(photo.id);
                  }}
                >
                  {photo.thumbnailUrl
                    ? <img src={photo.thumbnailUrl} alt="" aria-hidden="true" className="h-9 w-12 shrink-0 rounded border border-border object-contain" />
                    : <span aria-hidden="true" className="h-9 w-12 shrink-0 rounded border border-dashed border-border" />}
                  <span className="min-w-0 flex-1 truncate">{photo.title}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-secondary">{dimensionText(photo.width, photo.height)}</span>
                </button>
              ))}
            </div> : null}
          </div> : null}
        </div> : null}
        {references.length > 0 ? <div className="grid min-w-0 grid-cols-1 gap-2">
          {references.map(ref => (
            <div key={ref.id} data-general-image-send-reference-item={ref.id} className="grid min-w-0 grid-cols-1 gap-1.5 border-t border-border pt-2 first:border-t-0 first:pt-0">
              <div className="flex min-w-0 items-center gap-2">
                <div className="h-12 w-16 shrink-0 overflow-hidden rounded border border-border bg-panel-raised">
                  {ref.thumbnailUrl
                    ? <img data-general-image-send-reference-thumb={ref.id} src={ref.thumbnailUrl} alt={ref.name} className="h-full w-full object-contain" />
                    : ref.asset
                      ? <GeneralImagePreviewImage pixels={ref.asset} assetId={ref.asset.id} role="reference" alt={ref.name} className="h-full w-full object-contain" />
                      : <div aria-hidden="true" className="h-full w-full border border-dashed border-border" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p title={ref.name} className="truncate text-[12px] font-medium text-primary">{ref.name}</p>
                  <p className="text-[11px] tabular-nums text-secondary">{dimensionText(ref.width, ref.height)}</p>
                </div>
                {onRemoveReference ? (
                  <button
                    type="button"
                    data-general-image-send-reference-remove={ref.id}
                    aria-label={COPY.removeReference(ref.name)}
                    className={`${ASK_CONTROL_CLASS} min-h-11 shrink-0`}
                    disabled={sending}
                    onClick={() => onRemoveReference(ref.id)}
                  >
                    {SETUP_COPY.remove}
                  </button>
                ) : null}
              </div>
              {service ? (
                serviceSupportsReferences ? (
                  <div className="grid min-w-0 grid-cols-1 gap-1">
                    <label className="flex min-h-11 min-w-0 items-center gap-2 text-[12px] text-primary">
                      <input
                        data-general-image-send-reference-toggle={ref.id}
                        aria-label={COPY.sendReferenceToService(serviceLabel)}
                        className="min-h-4 min-w-4 shrink-0"
                        type="checkbox"
                        checked={Boolean(allowImageServices && ref.sendToImageService)}
                        disabled={sending || !allowImageServices}
                        onChange={event => onToggleReferenceImageService?.(ref.id, event.target.checked)}
                      />
                      <span className="min-w-0 break-words">{COPY.sendReferenceToService(serviceLabel)}</span>
                    </label>
                    {!allowImageServices ? <p className="text-[11px] leading-4 text-secondary">{COPY.turnOnImageServiceForReference}</p> : null}
                  </div>
                ) : (
                  <p className="text-[11px] leading-4 text-secondary">{COPY.serviceDoesNotAcceptReferences(serviceLabel)}</p>
                )
              ) : null}
            </div>
          ))}
          {canRememberReferencesForProject && onRememberReferencesForProjectChange ? (
            <label className="flex min-h-11 items-center gap-2 border-t border-border pt-1.5 text-[12px] text-primary">
              <input
                data-general-image-send-remember-references="true"
                className="min-h-4 min-w-4"
                type="checkbox"
                checked={rememberReferencesForProject}
                disabled={sending}
                onChange={event => onRememberReferencesForProjectChange(event.target.checked)}
              />
              <span>{COPY.useForThisProject}</span>
            </label>
          ) : null}
        </div> : null}
      </div> : null}
      {service ? <div data-general-image-send-card-image-service="true" className="grid min-w-0 grid-cols-1 gap-2 border-t border-border pt-2">
        <label className="flex min-h-11 items-center gap-2 text-[12px] text-primary">
          <input
            aria-label={SETUP_COPY.imageServiceConsent}
            className="min-h-4 min-w-4 shrink-0"
            type="checkbox"
            checked={allowImageServices}
            disabled={sending}
            onChange={event => onAllowImageServicesChange?.(event.target.checked)}
          />
          <span className="min-w-0 break-words">{SETUP_COPY.imageServiceConsent}</span>
        </label>
        {allowImageServices ? <div className="grid gap-1.5">
          <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-image-cost`}>
            {COPY.imageLimit}
            <input
              ref={limitInputRef}
              id={`${id}-image-cost`}
              aria-invalid={allowanceTooLow || undefined}
              className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] tabular-nums text-primary"
              type="text"
              inputMode="decimal"
              value={editingLimit ? limitDraft : generalImageMoney(maxImageCostMicros, 'left')}
              disabled={sending}
              onFocus={() => {
                selectLimitAfterFocusRef.current = true;
                setEditingLimit(true);
                setLimitDraft(formatEditableImageLimit(maxImageCostMicros));
              }}
              onMouseUp={event => {
                if (!selectLimitAfterFocusRef.current) return;
                event.preventDefault();
                selectLimitAfterFocusRef.current = false;
                event.currentTarget.select();
              }}
              onKeyDown={() => {
                selectLimitAfterFocusRef.current = false;
              }}
              onBlur={() => {
                selectLimitAfterFocusRef.current = false;
                setEditingLimit(false);
              }}
              onChange={event => {
                const numeric = event.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
                if (editingLimit) setLimitDraft(numeric);
                onMaxImageCostMicrosChange?.(parseImageLimitMicros(numeric));
              }}
            />
          </label>
          {allowanceTooLow ? <div data-general-image-allowance-fix="true" role="status" className="grid gap-1.5 rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary">
            <p>{rememberedAllowance
              ? COPY.rememberedAllowanceTooLow(generalImageMoney(maxImageCostMicros), generalImageMoney(effectiveRequiredHoldMicros))
              : COPY.allowanceTooLow(generalImageMoney(maxImageCostMicros), generalImageMoney(effectiveRequiredHoldMicros))}</p>
            {onMaxImageCostMicrosChange ? <button type="button" data-general-image-raise-allowance="true" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={sending} onClick={() => onMaxImageCostMicrosChange(effectiveRequiredHoldMicros)}>{SETUP_COPY.raiseLimitTo(generalImageMoney(effectiveRequiredHoldMicros))}</button> : null}
          </div> : null}
        </div> : null}
      </div> : null}
      <div className="flex flex-wrap items-start gap-2 border-t border-border pt-1">
        {/* Raw tool/model identifiers, planner spending limit, and full setup terms live inside What Is Shared. */}
        <details data-general-image-shared="true" className="min-w-0 flex-1">
          <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center text-[12px] text-secondary">{SETUP_COPY.whatIsShared}</summary>
          <div className="grid gap-2 pb-2 text-[11px] leading-4 text-secondary">
            {worker ? <p className="break-words">{generalImageWorkerSummary(worker)}</p> : null}
            {service && rawServiceName ? <p data-general-image-shared-service="true" className="break-words">{
              cropFirst && effectiveRequiredHoldMicros > 0 && effectiveRequiredHoldMicros < minSingleImageHoldMicros
                ? COPY.sharedImageServiceRegionalDetail(rawServiceName, generalImageMoney(effectiveRequiredHoldMicros), generalImageMoney(minSingleImageHoldMicros))
                : COPY.sharedImageServiceDetail(rawServiceName, generalImageMoney(service.maxCostMicrosPerCall))
            }</p> : null}
            {approvedReferenceNames.length > 0 ? <p data-general-image-shared-approved-references="true" className="break-words">{COPY.sharedApprovedReferences(serviceLabel, approvedReferenceNames)}</p> : null}
            {unapprovedReferenceNames.length > 0 ? <p data-general-image-shared-unapproved-references="true" className="break-words">{COPY.sharedUnapprovedReferences(unapprovedReferenceNames)}</p> : null}
            <p>{SETUP_COPY.noSharing}</p>
            <p>{SETUP_COPY.modelSharing}</p>
            {routing ? <p className="break-words">{routing}</p> : null}
            <p>{SETUP_COPY.previewsMeaning}</p>
            <p>{imageServiceActive ? SETUP_COPY.imageServicesOn : SETUP_COPY.imageServicesOff}</p>
            {imageServiceActive ? <p>{SETUP_COPY.imageServicesMeaning}</p> : null}
            <p data-general-image-shared-model-limit="true">{SETUP_COPY.modelAllowance(generalImageModelMoney(maxModelCostMicros))}</p>
            <p>{SETUP_COPY.modelCostMeaning}</p>
          </div>
        </details>
        <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={sending} onClick={onMoreOptions}>{COPY.moreOptions}</button>
      </div>
    </div>
    <footer ref={footerRef}
      data-general-image-send-footer="true"
      className="sticky -bottom-3 z-10 grid min-w-0 grid-cols-1 gap-1.5 rounded-b border-t border-border bg-panel-raised px-3 py-2 shadow-[0_-6px_14px_-6px_var(--shadow-raised)]"
    >
      {connected ? (
        <div data-general-image-send-recipient="true" className="grid min-w-0 grid-cols-1 gap-0.5 text-[12px] leading-4 text-primary">
          <p data-general-image-send-planner-recipient={wordsOnlyChoice ? 'words-only' : 'with-preview'} className="break-words">{wordsOnlyChoice ? recipients.plannerWordsOnlySentence : recipients.plannerSentence}</p>
          {recipients.imageServiceSentence ? <div className="flex min-w-0 flex-wrap items-start gap-1.5">
            {cropFirst ? <span data-general-image-send-crop-pill="true" title={COPY.cropFirstPillDetail} className="mt-0.5 inline-flex shrink-0 items-center rounded border border-ask bg-ask-muted px-1.5 py-0.5 text-[10px] font-medium leading-3 text-primary">{COPY.cropFirstPill}</span> : null}
            <p data-general-image-send-service-recipient="true" className="min-w-0 flex-1 break-words">{recipients.imageServiceSentence}</p>
          </div> : null}
        </div>
      ) : (
        <p role="status" className="grid gap-0.5 text-[12px] leading-4 text-secondary">
          {modelMissing ? <><span>{ENGINE_CONNECTION_COPY.modelMissing}</span><span>{ENGINE_CONNECTION_COPY.providerSetup}</span></> : COPY.connecting}
        </p>
      )}
      {connected && worker.imageProviderRefusal ? <p role="status" className="break-words text-[12px] leading-4 text-primary">
        {PROVIDER_REFUSAL_COPY.declined(worker.imageProviderRefusal)} {PROVIDER_REFUSAL_COPY.next(service?.provider)}
      </p> : null}
      {blockedReason ? <p className="text-[11px] leading-4 text-secondary">{blockedReason}</p> : null}
      <div className="grid gap-1.5">
        <GeneralImagePaidHoldDisclosure entry="send-card" summary={sendCardPaidDisclosure} />
        <button type="button" className={`${ASK_PRIMARY_CLASS} w-full`} disabled={disabled} onClick={() => onSend(true)}>{sending ? COPY.sending : COPY.sendWithPhoto}</button>
        <button
          type="button"
          data-general-image-send-without-preview="true"
          className="focus-ring justify-self-center px-1 py-1 text-[12px] leading-4 text-secondary underline decoration-border underline-offset-2 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50"
          disabled={disabled}
          onPointerEnter={() => setWordsOnlyChoice(true)}
          onPointerLeave={() => setWordsOnlyChoice(false)}
          onFocus={() => setWordsOnlyChoice(true)}
          onBlur={() => setWordsOnlyChoice(false)}
          onClick={() => onSend(false)}
        >
          {COPY.sendWithoutPhoto}
        </button>
      </div>
    </footer>
  </section>;
}
