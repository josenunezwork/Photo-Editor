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

export interface GeneralImageSendCardRegionData {
  readonly areaCount: number;
  readonly detectedCount: number;
  readonly inferredCount: number;
  readonly summary: string;
}

/**
 * Builds the send-card area count and copy from a detected region or mask asset so omitted/un-inferred areas
 * are immediately visible before sending (e.g. "46 areas found") and can be adjusted with Point/Brush.
 */
export function buildGeneralImageSendCardRegionData(input: Readonly<{
  region?: GeneralImageRegionReference | null;
  mask?: GeneralImageAsset | null;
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
  readonly onAdjustArea?: (mode: 'point' | 'brush') => void;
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
export function GeneralImageSendCard({ goal, worker, photoUrl, maxModelCostMicros, allowImageServices = false, onAllowImageServicesChange, maxImageCostMicros = 0, onMaxImageCostMicrosChange, requiredImageHoldMicros, rememberedAllowance = false, typicalImageMicros = null, imageCostDisclosure = null, imageServiceDisclosure = null, paidHoldSummary = null, regionData = null, regionSummary = null, regionOverlayUrl = null, onAdjustArea, sending, blockedReason, onSend, onMoreOptions }: GeneralImageSendCardProps) {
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
  return <section tabIndex={-1} aria-label={COPY.region} data-general-image-send-card="true" className="grid gap-3 rounded border border-border bg-panel-raised p-3 animate-pop-in">
    <p data-general-image-request="ask" className="break-words text-[13px] leading-5 text-primary">{SETUP_COPY.requestQuote(goal)}</p>
    <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-2">
      {photoUrl ? <img data-general-image-send-photo="true" src={photoUrl} alt={COPY.photoAlt} className="h-14 w-20 rounded border border-border object-contain" />
        : <div aria-hidden="true" className="h-14 w-20 rounded border border-dashed border-border" />}
      <p className="text-[12px] leading-4 text-secondary">{COPY.photoMeaning}</p>
    </div>
    {resolvedRegionSummary ? <div data-general-image-send-region="true" data-general-image-send-region-count={regionData ? String(regionData.areaCount) : undefined} className="grid gap-2 rounded border border-border bg-panel p-2">
      <p data-general-image-send-region-summary="true" className="text-[12px] font-medium text-primary">{resolvedRegionSummary}</p>
      {regionOverlayUrl ? <img data-general-image-send-region-overlay="true" src={regionOverlayUrl} alt={resolvedRegionSummary} className="max-h-32 w-full rounded border border-border object-contain" /> : null}
      {onAdjustArea ? <div className="flex flex-wrap gap-2">
        <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={sending} onClick={() => onAdjustArea('point')}>{ASK_AREA_COPY.pointToolShort}</button>
        <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} disabled={sending} onClick={() => onAdjustArea('brush')}>{ASK_AREA_COPY.brushToolShort}</button>
      </div> : null}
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
