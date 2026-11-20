import { engineEstimate } from './generalImageEstimate';
import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { useId } from 'react';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { countMaskAssetAreas } from '@/lib/automation/generalImage/regionOverlay';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageAsset, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_SEND_CARD_COPY as COPY } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY, generalImageModelMoney, generalImageRoutingSummary, generalImageServiceName, generalImageWorkerSummary } from './generalImageSetupCopy';
import { generalImageMoney } from './generalImageMoney';
import { GeneralImagePaidHoldDisclosure } from './generalImagePaidDisclosure';

const THUMBNAIL_MASK_RGB: readonly [number, number, number] = [255, 122, 80];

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

export interface GeneralImageSendCardProps {
  readonly goal: string;
  /** The paired engine, or null while it is being checked. */
  readonly worker: GeneralImageWorkerStatus | null;
  /** An on-device picture of the open photo; it goes nowhere. Null while none can be drawn. */
  readonly photoUrl: string | null;
  readonly maxModelCostMicros: number;
  /** Whether the person has opted into the paired image service on this card (unticked unless remembered for this service). */
  readonly allowImageServices?: boolean;
  readonly onAllowImageServicesChange?: (allowed: boolean) => void;
  readonly maxImageCostMicros?: number;
  readonly onMaxImageCostMicrosChange?: (micros: number) => void;
  /** Minimum image hold required before sending (per-image hold × selected options); defaults to the worker's per-image hold. */
  readonly requiredImageHoldMicros?: number;
  /** True when the current image limit came from a remembered tab setup and sits below the required hold. */
  readonly rememberedAllowance?: boolean;
  /** Median settled per-image charge from this device's own receipts for the paired service, or null when none exist yet. */
  readonly typicalImageMicros?: number | null;
  readonly imageCostDisclosure?: string | null;
  readonly imageServiceDisclosure?: string | null;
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
 * press that captures the photo shown here (ADR 0091). What Start discloses (ADR 0092) is in the card or under its
 * What Is Shared, in the form's own sentences; the full form is one step away under More Options.
 */
export function GeneralImageSendCard({ goal, worker, photoUrl, maxModelCostMicros, allowImageServices = false, onAllowImageServicesChange, maxImageCostMicros = 0, onMaxImageCostMicrosChange, requiredImageHoldMicros, rememberedAllowance = false, typicalImageMicros = null, imageCostDisclosure = null, imageServiceDisclosure = null, paidHoldSummary = null, regionData = null, regionSummary = null, regionOverlayUrl = null, areaOverlayUrl = null, hasMarkedArea = false, areaToolMode = 'idle', areaFinding = false, onAdjustArea, onClearArea, sending, blockedReason, onSend, onMoreOptions }: GeneralImageSendCardProps) {
  const id = useId();
  const connected = worker !== null && worker.runtime === 'ready' && worker.providerReady;
  const modelMissing = worker !== null && !worker.providerReady;
  const service = worker?.imageService ?? null;
  const serviceName = generalImageServiceName(worker);
  const imageServiceActive = Boolean((allowImageServices && service) || imageServiceDisclosure);
  const typicalAmount = typicalImageMicros !== null && Number.isSafeInteger(typicalImageMicros) && typicalImageMicros > 0
    ? generalImageMoney(typicalImageMicros)
    : null;
  const minSingleImageHoldMicros = service?.maxCostMicrosPerCall ?? 0;
  const effectiveRequiredHoldMicros = allowImageServices && service
    ? Math.max(minSingleImageHoldMicros, requiredImageHoldMicros ?? minSingleImageHoldMicros)
    : 0;
  const allowanceTooLow = Boolean(allowImageServices && service && effectiveRequiredHoldMicros > 0 && maxImageCostMicros < effectiveRequiredHoldMicros);
  const disabled = !connected || sending || blockedReason !== null || allowanceTooLow;
  const estimate = engineEstimate(worker);
  const routing = generalImageRoutingSummary(worker);
  const resolvedRegionSummary = regionData?.summary ?? regionSummary;
  const thumbnailMarked = hasMarkedArea || Boolean(areaOverlayUrl) || Boolean(resolvedRegionSummary);
  const areaToolHint = areaFinding
    ? ASK_AREA_COPY.findingObject
    : areaToolMode === 'point'
      ? ASK_AREA_COPY.pointHint
      : areaToolMode === 'brush'
        ? ASK_AREA_COPY.brushHint
        : null;
  const areaButtonClass = (active: boolean) => `${ASK_CONTROL_CLASS} min-h-11 ${active ? 'border-ask bg-ask-muted font-medium text-primary' : ''}`;
  return <section tabIndex={-1} aria-label={COPY.region} data-general-image-send-card="true" className="grid gap-3 rounded border border-border bg-panel-raised p-3 animate-pop-in">
    <p data-general-image-request="ask" className="break-words text-[13px] leading-5 text-primary">{SETUP_COPY.requestQuote(goal)}</p>
    <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2">
      <div
        data-general-image-send-photo-container="true"
        data-general-image-send-photo-marked={thumbnailMarked ? 'true' : undefined}
        className={`relative h-14 w-20 overflow-hidden rounded border ${thumbnailMarked ? 'border-ask' : 'border-border'}`}
      >
        {photoUrl ? <img data-general-image-send-photo="true" src={photoUrl} alt={COPY.photoAlt} className="h-full w-full object-contain" />
          : <div aria-hidden="true" className="h-full w-full border border-dashed border-border" />}
        {areaOverlayUrl ? <img data-general-image-send-photo-overlay="true" src={areaOverlayUrl} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-contain" /> : null}
      </div>
      <p className="text-[12px] leading-4 text-secondary">{COPY.photoMeaning}</p>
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
    <p data-engine-estimate="true" className="w-fit rounded-full border border-border px-2 py-1 text-[11px] text-secondary">{connected ? ENGINE_CONNECTION_COPY.estimate(estimate.minutes, imageServiceActive ? null : estimate.costMicros) : modelMissing ? ENGINE_CONNECTION_COPY.modelMissing : ENGINE_CONNECTION_COPY.checking}</p>
    {connected ? <p data-general-image-send-recipient="true" className="text-[12px] leading-5 text-primary">{COPY.recipient(`${worker.provider} / ${worker.model}`, generalImageModelMoney(maxModelCostMicros))}</p>
      : <p role="status" className="text-[12px] leading-5 text-secondary">{modelMissing ? ENGINE_CONNECTION_COPY.providerSetup : COPY.connecting}</p>}
    {service && serviceName ? <div data-general-image-send-card-image-service="true" className="grid gap-2 border-t border-border pt-2">
      <label className="flex min-h-11 items-start gap-2 text-[12px] text-primary">
        <input
          aria-label={SETUP_COPY.imageServiceConsent}
          className="mt-1 min-h-4 min-w-4"
          type="checkbox"
          checked={allowImageServices}
          disabled={sending}
          onChange={event => onAllowImageServicesChange?.(event.target.checked)}
        />
        <span>
          {SETUP_COPY.imageServiceConsent}
          <span data-general-image-send-service-meaning="true" className="mt-1 block text-[11px] leading-4 text-secondary">
            {COPY.imageServiceMeaning(serviceName, generalImageMoney(service.maxCostMicrosPerCall), typicalAmount)}
          </span>
        </span>
      </label>
      {allowImageServices ? <div className="grid gap-1">
        <label className="grid gap-1 text-[12px] text-primary" htmlFor={`${id}-image-cost`}>
          {SETUP_COPY.maximumCost}
          <input
            id={`${id}-image-cost`}
            aria-describedby={imageCostDisclosure ? `${id}-image-cost-disclosure` : undefined}
            aria-invalid={allowanceTooLow || undefined}
            className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] text-primary"
            type="number"
            min={String(minSingleImageHoldMicros / 1_000_000)}
            max="100"
            step="0.01"
            value={maxImageCostMicros / 1_000_000}
            disabled={sending}
            onChange={event => onMaxImageCostMicrosChange?.(Math.max(0, Math.round((Number(event.target.value) || 0) * 1_000_000)))}
          />
        </label>
        {imageCostDisclosure ? <span id={`${id}-image-cost-disclosure`} className="text-[11px] leading-4 text-secondary">{imageCostDisclosure}</span> : null}
        {allowanceTooLow ? <div data-general-image-allowance-fix="true" role="status" className="grid gap-1.5 rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary">
          <p>{rememberedAllowance
            ? COPY.rememberedAllowanceTooLow(generalImageMoney(maxImageCostMicros), generalImageMoney(effectiveRequiredHoldMicros))
            : COPY.allowanceTooLow(generalImageMoney(maxImageCostMicros), generalImageMoney(effectiveRequiredHoldMicros))}</p>
          {onMaxImageCostMicrosChange ? <button type="button" data-general-image-raise-allowance="true" className={`${ASK_CONTROL_CLASS} min-h-11 w-fit`} disabled={sending} onClick={() => onMaxImageCostMicrosChange(effectiveRequiredHoldMicros)}>{SETUP_COPY.raiseLimitTo(generalImageMoney(effectiveRequiredHoldMicros))}</button> : null}
        </div> : null}
      </div> : null}
    </div> : null}
    {imageServiceDisclosure && !service ? <p className="text-[12px] leading-5 text-primary">{imageServiceDisclosure}</p> : null}
    {blockedReason ? <p className="text-[11px] leading-4 text-secondary">{blockedReason}</p> : null}
    <div className="grid gap-1">
      <GeneralImagePaidHoldDisclosure entry="send-card" summary={paidHoldSummary} />
      <button type="button" className={`${ASK_PRIMARY_CLASS} w-full`} disabled={disabled} aria-describedby={`${id}-with`} onClick={() => onSend(true)}>{sending ? COPY.sending : COPY.sendWithPhoto}</button>
      <p id={`${id}-with`} className="text-[11px] leading-4 text-secondary">{COPY.sendWithPhotoMeaning(connected ? worker.provider : COPY.providerFallback)}</p>
    </div>
    <div className="grid gap-1">
      <button type="button" className={`${ASK_CONTROL_CLASS} w-full`} disabled={disabled} aria-describedby={`${id}-without`} onClick={() => onSend(false)}>{COPY.sendWithoutPhoto}</button>
      <p id={`${id}-without`} className="text-[11px] leading-4 text-secondary">{imageServiceActive ? COPY.sendWithoutPreviewsWithImageService : COPY.sendWithoutPhotoMeaning}</p>
    </div>
    <p className="text-[11px] leading-4 text-secondary">{COPY.kept}</p>
    <div className="flex flex-wrap items-start gap-2 border-t border-border pt-1">
      {/* The form's own What Is Shared sentences, once each; the image-service choice stays unticked unless explicitly chosen or remembered for this exact service. */}
      <details data-general-image-shared="true" className="min-w-0 flex-1">
        <summary className="focus-ring inline-flex min-h-11 cursor-pointer items-center text-[12px] text-secondary">{SETUP_COPY.whatIsShared}</summary>
        <div className="grid gap-2 pb-2 text-[11px] leading-4 text-secondary">
          {worker ? <p className="break-words">{generalImageWorkerSummary(worker)}</p> : null}
          <p>{SETUP_COPY.noSharing}</p>
          <p>{SETUP_COPY.modelSharing}</p>
          {routing ? <p className="break-words">{routing}</p> : null}
          <p>{SETUP_COPY.previewsMeaning}</p>
          <p>{imageServiceActive ? SETUP_COPY.imageServicesOn : SETUP_COPY.imageServicesOff}</p>
          {imageServiceActive ? <p>{SETUP_COPY.imageServicesMeaning}</p> : null}
          <p>{SETUP_COPY.modelCostMeaning}</p>
        </div>
      </details>
      <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={sending} onClick={onMoreOptions}>{COPY.moreOptions}</button>
    </div>
  </section>;
}
