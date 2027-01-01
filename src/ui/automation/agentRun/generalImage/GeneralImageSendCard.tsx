import { ENGINE_CONNECTION_COPY, REPLAY_ENGINE_WORKER_ID } from './generalImageConnectionCopy';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { ChevronRight } from 'lucide-react';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { wholePhotoCallFitsServiceCeiling, wholePhotoRoute } from '@/automationRuntime/generalImage/imageRouteAvailability';
import { imageServiceSupportsApprovedReferences } from '@/lib/automation/generalImage/approvedReferences';
import { countMaskAssetAreas } from '@/lib/automation/generalImage/regionOverlay';
import type { GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageAsset, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { dimensionText } from '@/lib/shell/copyFormat';
import { GeneralImagePreviewImage } from './GeneralImagePreviewImage';
import { imageServiceDisplayName, isPaidApiPlanner, plannerDisplayName } from './generalImageDisplayNames';
import type { GeneralImageProjectReferencePhoto } from './generalImageProjectReferences';
import { GENERAL_IMAGE_SEND_CARD_COPY as COPY, describeGeneralImageSendRecipients, type GeneralImageSendExtraData } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY as PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY, generalImageModelMoney, generalImageRoutingSummary, generalImageServiceName, generalImageWorkerSummary } from './generalImageSetupCopy';
import { generalImageMoney } from './generalImageMoney';
import { generalImageScrollport, scrollTaskToStart } from './generalImageScrollport';
import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import { generalImageEngineProblemBlocksSend } from '@/lib/automation/generalImage/engineProblem';
import { BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { engineProblemSentence } from './engineProblemCopy';
import { EngineProblemFixRow } from './EngineProblemFixRow';
import { useFreshEngineProblem } from './engineProblemFreshness';
import { GeneralImagePaidHoldDisclosure, formatSendCardPaidHoldDisclosure } from './generalImagePaidDisclosure';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { energyView } from '@/ui/primitives/energy';
import { FIELD_CLASS, FIELD_FIGURE_CLASS } from '@/ui/primitives/textFieldClass';

const SPIN_WORKING = energyView('working');

const THUMBNAIL_MASK_RGB: readonly [number, number, number] = [255, 122, 80];
/** Ask's quiet control: 28 px on a fine pointer, 44 px under a coarse one, with Ask's focus hue. */
const QUIET_CONTROL_CLASS = `${ASK_CONTROL_CLASS} ask-focus-ring`;
/** One segment of the Point/Brush control: 28 px tall on a fine pointer, 44 px under a coarse one. */
const SEGMENT_CLASS = `${BUTTON_SEGMENT} ask-focus-ring min-w-12`;
/** "logo" or "logos" as its own word or file-name part (my_logo.png, logo-v2), never inside another word (catalogo). */
const LOGO_WORD = /(?:^|[^a-z])logos?(?![a-z])/iu;
/** The Send button while the engine connects or the send is starting: flat and plainly disabled, not a dimmed orange. */
const FLAT_WAITING_CLASS = 'inline-flex min-h-7 w-full cursor-progress items-center justify-center gap-2 rounded border border-transparent bg-[var(--button-disabled-fill)] px-3 py-1 text-[12px] font-medium leading-4 text-secondary [@media(pointer:coarse)]:min-h-11';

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
  /** Ask opened this card by itself after answering that it cannot do the request on this device: the card says why. */
  readonly deviceCannot?: boolean;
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
  /** What each Send button would send beyond the fixed sentence (`extraDataOf`). */
  readonly extraData?: GeneralImageSendExtraData;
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
  /** Why a follow-up to a kept edit stopped at this card, and what the request is limited to (`markNote` in the copy). */
  readonly markNote?: string | null;
  /** The area is one the engine found, not a mark the person made. */
  readonly engineArea?: boolean;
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
  /** Said beside the Send buttons after a press that sent nothing, because the card had not named everything. */
  readonly stopNotice?: string | null;
  readonly onSend: (sharePreviews: boolean) => void;
  readonly onMoreOptions: () => void;
}

/**
 * A request carried from Ask is answered by one card, not the setup form. Neither send button is
 * pre-selected; pressing one is the person's own choice about previews and their own start (ADR 0097), and it is the
 * press that captures the photo shown here (ADR 0091). What Start discloses (ADR 0092, ADR 0164) is stated once on the
 * card as two recipient rows from `describeGeneralImageSendRecipients` and in full under What leaves this device; the
 * full form is one step away under More options. One calm surface: header, the image-service switch with its money
 * line and limit, then the optional marking and references, separated by hairlines rather than nested boxes.
 */
export function GeneralImageSendCard({ goal, deviceCannot = false, worker, photoUrl, maxModelCostMicros, allowImageServices = false, onAllowImageServicesChange, maxImageCostMicros = 0, onMaxImageCostMicrosChange, requiredImageHoldMicros, regionalCropScope, extraData, rememberedAllowance = false, remainingImageAllowanceMicros, paidHoldSummary = null, regionData = null, regionSummary = null, regionOverlayUrl = null, areaOverlayUrl = null, hasMarkedArea = false, markNote = null, engineArea = false, areaToolMode = 'idle', areaFinding = false, onAdjustArea, onClearArea, references = [], onAddReferenceFile, projectPhotos = [], projectPhotosLoading = false, onOpenProjectPhotos, onAddProjectReference, onToggleReferenceImageService, onRemoveReference, canAddMoreReferences = true, canRememberReferencesForProject = false, rememberReferencesForProject = false, onRememberReferencesForProjectChange, sending, blockedReason, stopNotice = null, onSend, onMoreOptions }: GeneralImageSendCardProps) {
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
  // A problem only the person can fix (engineProblem.ts) is said in the footer. Send is withheld only while the engine
  // has just checked it (a missing tool or key, a stopped sandbox); remembered news is a warning and Send stays on.
  const engineProblem = useFreshEngineProblem(worker?.engineProblem ?? null);
  const problemBlocks = generalImageEngineProblemBlocksSend(engineProblem);
  const connected = worker !== null && worker.runtime === 'ready' && worker.providerReady && !problemBlocks;
  const modelMissing = worker !== null && !worker.providerReady && !problemBlocks;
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
  const wholePhoto = service ? wholePhotoRoute(service, engineArea) : 'asks-first';
  const extra = [...(extraData?.withPreview ?? []), ...(extraData?.wordsOnly ?? [])];
  const plannerAdds = (worker?.modelRouting?.plannerProvider ?? worker?.provider) === 'claude-cli' ? addedBy('claude') : null;
  const recipients = describeGeneralImageSendRecipients({
    plannerLabel,
    plannerPaidLimit,
    imageServiceActive,
    serviceLabel,
    approvedReferenceNames,
    cropFirst,
    ...(service ? { wholePhoto, imageProvider: service.provider } : {}),
    ...(extraData ? { extraData } : {}),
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
  // The field beside the cost line already shows the limit, so "· $X left" appears only once it differs (mid-request).
  const sendCardPaidDisclosure = formatSendCardPaidHoldDisclosure(
    paidHoldSummary,
    // What is left of the limit says nothing about a picture the limit does not cover.
    service?.provider === 'agy' || allowImageServices && effectiveRemainingMicros === maxImageCostMicros ? null : effectiveRemainingMicros,
  );
  const areaToolHint = areaFinding
    ? ASK_AREA_COPY.findingObject
    : areaToolMode === 'point'
      ? ASK_AREA_COPY.pointHint
      : areaToolMode === 'brush'
        ? ASK_AREA_COPY.brushHint
        : null;
  const footerRef = useRef<HTMLElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  /** Native scrolling can leave a row inside the scrollport but under the sticky recipient and Send controls. */
  function keepAboveFooter(target: Element | null | undefined) {
    const footer = footerRef.current, body = footer?.closest<HTMLElement>('[data-general-image-body]');
    if (!target || !footer || !body) return;
    const scrollport = generalImageScrollport(body);
    const visibleBottom = Math.min(footer.getBoundingClientRect().top, scrollport.getBoundingClientRect().bottom);
    const overlap = target.getBoundingClientRect().bottom + 4 - visibleBottom;
    if (overlap > 0) scrollport.scrollTop += overlap;
  }
  // The footer grows with what it has to say; in a short window that must not hide the price.
  useLayoutEffect(() => {
    keepAboveFooter(cardRef.current?.querySelector('[data-general-image-paid-hold="send-card"]'));
  }, [recipients.plannerSentence, recipients.imageServiceSentence, stopNotice]);
  // Sending greys the pressed button and then takes the card away, and the browser would drop keyboard focus to the page:
  // the card holds it while it sends, and the turn it stood in after that.
  const send = (sharePreview: boolean) => {
    if (cardRef.current?.contains(document.activeElement)) cardRef.current.focus({ preventScroll: true });
    onSend(sharePreview);
  };
  useLayoutEffect(() => {
    const card = cardRef.current;
    // Looked up as it leaves: the panel is moved to its turn after the card is first built.
    return () => { if (card && document.activeElement === card) card.closest<HTMLElement>('[data-ask-now-turn]')?.focus({ preventScroll: true }); };
  }, []);
  // In a short window the sticky footer covers most of the card: open on its first lines, where the cost and limit are.
  // The card is built before its place in the thread is laid out, so this waits until it is on screen; it looks again
  // when the connection answers, because the image service's lines are what make the card tall.
  const hasService = Boolean(service);
  useEffect(() => {
    const card = cardRef.current;
    if (!card || typeof IntersectionObserver === 'undefined') return undefined;
    const shown = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      shown.disconnect();
      scrollTaskToStart(card);
    });
    shown.observe(card);
    return () => shown.disconnect();
  }, [hasService]);
  const connecting = !connected && !modelMissing && !problemBlocks;
  const flatSend = connecting || sending;
  const referenceNoun = LOGO_WORD.test(goal) || references.some(ref => LOGO_WORD.test(ref.name)) ? 'logo' : 'reference';
  // Only references the image service will receive sit beside the request; an unticked one stays in its own row.
  const headerReferences = references.filter(ref => imageServiceActive && serviceSupportsReferences && ref.sendToImageService).slice(0, 2);
  const markEmpty = !resolvedRegionSummary;
  // Toggling the picker re-renders the Reference photos row under Add a reference; keep keyboard focus on it.
  const addReferenceRef = useRef<HTMLButtonElement>(null);
  const refocusAddReferenceRef = useRef(false);
  useLayoutEffect(() => {
    if (!refocusAddReferenceRef.current) return;
    refocusAddReferenceRef.current = false;
    addReferenceRef.current?.focus();
  }, [referencePickerOpen]);
  const areaPreview = regionOverlayUrl
    ? <img data-general-image-send-region-overlay="true" src={regionOverlayUrl} alt={resolvedRegionSummary ?? COPY.markArea} className="max-h-36 w-full rounded object-contain" />
    : (thumbnailMarked || cropFirst) && photoUrl && areaOverlayUrl
      ? <div data-general-image-send-area-preview="true" className="relative mx-auto max-h-36 w-fit max-w-full overflow-hidden rounded">
        <img src={photoUrl} alt={COPY.areaPreviewAlt} className="block max-h-36 w-auto max-w-full object-contain" />
        <img src={areaOverlayUrl} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-contain" />
      </div>
      : null;
  const areaTools = onAdjustArea ? <div role="group" aria-label={COPY.markArea} className={SEGMENT_TRACK}>
    {(['point', 'brush'] as const).map(mode => <button key={mode} type="button" data-general-image-send-area-tool={mode} aria-pressed={areaToolMode === mode}
      className={SEGMENT_CLASS}
      disabled={sending || areaFinding} onClick={() => onAdjustArea(mode)}>{mode === 'point' ? ASK_AREA_COPY.pointToolShort : ASK_AREA_COPY.brushToolShort}</button>)}
  </div> : null;
  const addReferenceButton = onAddReferenceFile || onAddProjectReference ? (
    <button
      ref={addReferenceRef}
      type="button"
      data-general-image-send-add-reference="true"
      aria-expanded={referencePickerOpen}
      className={`${QUIET_CONTROL_CLASS} shrink-0`}
      disabled={sending || !canAddMoreReferences}
      onClick={event => {
        const next = !referencePickerOpen;
        refocusAddReferenceRef.current = event.currentTarget === document.activeElement;
        setReferencePickerOpen(next);
        if (next) onOpenProjectPhotos?.();
      }}
    >
      {COPY.addReferencePhoto}
    </button>
  ) : null;
  const markSection = resolvedRegionSummary || onAdjustArea ? <div
        data-general-image-send-mark-area="true"
        data-general-image-send-region={resolvedRegionSummary ? 'true' : undefined}
        data-general-image-send-region-count={regionData ? String(regionData.areaCount) : undefined}
        className="grid min-w-0 gap-2 py-2.5"
      >
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-primary">{COPY.markArea}</p>
            {resolvedRegionSummary ? <p data-general-image-send-region-summary="true" className="text-[11px] leading-4 text-secondary">{resolvedRegionSummary}</p> : null}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {areaTools}
          </div>
        </div>
        {markEmpty && !areaToolHint && markNote === null ? <p className="text-[11px] leading-4 text-secondary">{COPY.markAreaHint}</p> : null}
        {areaPreview}
        {hasMarkedArea && onClearArea ? <button type="button" data-general-image-send-area-clear="true" className={`${QUIET_CONTROL_CLASS} w-fit`} disabled={sending} onClick={onClearArea}>{COPY.removeArea}</button> : null}
        {areaToolHint ? <p role="status" data-general-image-send-area-hint="true" className="text-[11px] leading-4 text-secondary">{areaToolHint}</p> : null}
      </div> : null;
  const referenceSection = showReferenceSection ? <div data-general-image-send-references="true" className="grid min-w-0 grid-cols-1 gap-2 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] font-medium text-primary">{COPY.referencePhotos}</p>
          {addReferenceButton}
        </div>
        {referencePickerOpen ? <div data-general-image-send-reference-picker="true" className="grid min-w-0 grid-cols-1 gap-2 rounded bg-panel p-2">
          {onAddReferenceFile ? (
            <label className={`focus-ring-within ${QUIET_CONTROL_CLASS} w-fit`}>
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
            {projectPhotosLoading ? <p role="status" className="p-6 text-center text-[11px] leading-4 text-secondary">{COPY.loadingProjectPhotos}</p> : null}
            {!projectPhotosLoading && projectPhotos.length === 0 ? <p className="p-6 text-center text-[11px] leading-4 text-secondary">{COPY.noProjectPhotos}</p> : null}
            {!projectPhotosLoading && projectPhotos.length > 0 ? <div className="grid max-h-40 min-w-0 grid-cols-1 gap-0.5 overflow-y-auto pb-1">
              {projectPhotos.map(photo => (
                <button
                  key={photo.id}
                  type="button"
                  data-general-image-send-project-photo={photo.id}
                  className="btn btn-ghost focus-ring ask-focus-ring mo-press flex min-h-9 min-w-0 items-center gap-2 rounded px-1.5 py-1 text-left text-[12px] text-primary hover:bg-button-fill [@media(pointer:coarse)]:min-h-11"
                  disabled={sending || !canAddMoreReferences}
                  onClick={() => {
                    setReferencePickerOpen(false);
                    onAddProjectReference(photo.id);
                  }}
                >
                  {photo.thumbnailUrl
                    ? <img src={photo.thumbnailUrl} alt="" aria-hidden="true" className="h-7 w-9 shrink-0 rounded-sm object-contain" />
                    : <span aria-hidden="true" className="h-7 w-9 shrink-0 rounded-sm border border-dashed border-border" />}
                  <span className="min-w-0 flex-1 truncate">{photo.title}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-secondary">{dimensionText(photo.width, photo.height)}</span>
                </button>
              ))}
            </div> : null}
          </div> : null}
        </div> : null}
        {references.length > 0 ? <div className="grid min-w-0 grid-cols-1 gap-2">
          {references.map(ref => (
            <div key={ref.id} data-general-image-send-reference-item={ref.id} className="grid min-w-0 grid-cols-1 gap-1">
              <div className="flex min-w-0 items-center gap-2">
                <div className="h-9 w-12 shrink-0 overflow-hidden rounded-[6px] bg-[var(--reference-ground)]">
                  {ref.thumbnailUrl
                    ? <img data-general-image-send-reference-thumb={ref.id} src={ref.thumbnailUrl} alt={ref.name} className="h-full w-full object-contain" />
                    : ref.asset
                      ? <GeneralImagePreviewImage pixels={ref.asset} assetId={ref.asset.id} role="reference" alt={ref.name} className="h-full w-full object-contain" />
                      : <div aria-hidden="true" className="h-full w-full border border-dashed border-border" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p title={ref.name} className="truncate text-[12px] text-primary">{ref.name}</p>
                  <p className="text-[11px] tabular-nums text-secondary">{dimensionText(ref.width, ref.height)}</p>
                </div>
                {onRemoveReference ? (
                  <button
                    type="button"
                    data-general-image-send-reference-remove={ref.id}
                    aria-label={COPY.removeReference(ref.name)}
                    className={`${QUIET_CONTROL_CLASS} shrink-0`}
                    disabled={sending}
                    onClick={() => onRemoveReference(ref.id)}
                  >
                    {SETUP_COPY.remove}
                  </button>
                ) : null}
              </div>
              {service ? (
                serviceSupportsReferences ? (
                  <div className="grid min-w-0 grid-cols-1 gap-0.5">
                    <Checkbox
                      data-general-image-send-reference-toggle={ref.id}
                      aria-label={COPY.sendReferenceToService(serviceLabel, referenceNoun)}
                      rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11 min-w-0"
                      className="min-w-0"
                      label={<span className="break-words">{COPY.sendReferenceToService(serviceLabel, referenceNoun)}</span>}
                      checked={Boolean(allowImageServices && ref.sendToImageService)}
                      disabled={sending || !allowImageServices}
                      onChange={event => onToggleReferenceImageService?.(ref.id, event.target.checked)}
                    />
                    {!allowImageServices ? <p className="pl-6 text-[11px] leading-4 text-secondary">{COPY.turnOnImageServiceForReference}</p>
                      : !ref.sendToImageService ? <p data-general-image-send-reference-unticked-note={ref.id} className="pl-6 text-[11px] leading-4 text-ask-hover">{COPY.referenceNotSent(serviceLabel, referenceNoun)}</p>
                        : null}
                  </div>
                ) : (
                  <p className="text-[11px] leading-4 text-secondary">{COPY.serviceDoesNotAcceptReferences(serviceLabel)}</p>
                )
              ) : null}
            </div>
          ))}
          {canRememberReferencesForProject && onRememberReferencesForProjectChange ? (
            <Checkbox
              data-general-image-send-remember-references="true"
              rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11"
              label={COPY.useForThisProject}
              checked={rememberReferencesForProject}
              disabled={sending}
              onChange={event => onRememberReferencesForProjectChange(event.target.checked)}
            />
          ) : null}
          {canRememberReferencesForProject && rememberReferencesForProject ? <p className="pl-6 text-[11px] leading-4 text-secondary"
            data-general-image-send-remember-note="true">{COPY.useForThisProjectNote}</p> : null}
        </div> : null}
      </div> : null;
  // The card's body scrolls inside the panel while the footer stays sticky flush with the scrollport bottom
  // (`-bottom-3` offsets the panel body's `p-3` bottom padding so scrolled content never peeks underneath). Focus
  // moves to the section itself when the card opens, so it draws no ring; its 12 px border encloses the footer too.
  return <section ref={cardRef} tabIndex={-1} aria-label={COPY.region} aria-describedby={markNote ? `${id}-mark-note` : undefined} data-general-image-send-card="true" className="grid min-w-0 grid-cols-1 rounded-panel bg-panel-raised outline-none animate-pop-in focus:outline-none">
    <div data-general-image-send-body="true" className="grid min-w-0 grid-cols-1 divide-y divide-border px-3" onFocusCapture={event => keepAboveFooter(event.target)}>
      {deviceCannot ? <p data-general-image-send-device-cannot="true" className="py-2 text-[11px] leading-4 text-secondary">{COPY.deviceCannot}</p> : null}
      {markNote ? <p id={`${id}-mark-note`} data-general-image-send-mark-note="true" className="py-2 text-[11px] leading-4 text-secondary">{markNote}</p> : null}
      <div className="flex min-w-0 items-center gap-2.5 py-3">
        <div
          data-general-image-send-photo-container="true"
          data-general-image-send-photo-marked={thumbnailMarked ? 'true' : undefined}
          className={`relative h-12 w-16 shrink-0 overflow-hidden rounded border ${thumbnailMarked ? 'border-ask' : 'border-transparent'}`}
        >
          {photoUrl ? <img data-general-image-send-photo="true" src={photoUrl} alt={COPY.photoAlt} className="h-full w-full object-contain" />
            : <div aria-hidden="true" className="h-full w-full bg-panel" />}
          {areaOverlayUrl ? <img data-general-image-send-photo-overlay="true" src={areaOverlayUrl} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-contain" /> : null}
        </div>
        {headerReferences.map(ref => <div key={ref.id} data-general-image-send-header-reference={ref.id} aria-hidden="true" className="h-12 w-12 shrink-0 overflow-hidden rounded bg-[var(--reference-ground)]">
          {ref.thumbnailUrl
            ? <img src={ref.thumbnailUrl} alt="" className="h-full w-full object-contain" />
            : ref.asset
              ? <GeneralImagePreviewImage pixels={ref.asset} assetId={ref.asset.id} role="reference" alt="" className="h-full w-full object-contain" />
              : null}
        </div>)}
        <p data-general-image-request="ask" className="min-w-0 flex-1 break-words text-[13px] leading-5 text-primary">{SETUP_COPY.requestQuote(goal)}</p>
      </div>
      {service ? <div data-general-image-send-card-image-service="true" className="grid min-w-0 grid-cols-1 gap-1.5 py-2.5">
        <Checkbox
          aria-label={SETUP_COPY.imageServiceConsent}
          rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11 font-medium"
          label={<span className="min-w-0 break-words">{SETUP_COPY.imageServiceConsent}</span>}
          checked={allowImageServices}
          disabled={sending}
          onChange={event => onAllowImageServicesChange?.(event.target.checked)}
        />
        <div className="grid min-w-0 gap-1.5 pl-6">
          <GeneralImagePaidHoldDisclosure entry="send-card" summary={sendCardPaidDisclosure} className="min-w-0 text-[11px] leading-4 text-secondary" />
          {allowImageServices ? <label className="flex w-fit shrink-0 items-center gap-1.5 text-[11px] text-secondary" htmlFor={`${id}-image-cost`}>
            {COPY.imageLimit}
            <input
              ref={limitInputRef}
              id={`${id}-image-cost`}
              aria-invalid={allowanceTooLow || undefined}
              className={FIELD_CLASS.panel + FIELD_FIGURE_CLASS + ' ask-focus-ring w-[5.5rem]'}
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
          </label> : null}
        </div>
      </div> : <GeneralImagePaidHoldDisclosure entry="send-card" summary={sendCardPaidDisclosure} className="py-2 text-[11px] leading-4 text-secondary" />}
      {/* Attached references decide what the image service sees, so they come before marking (which a logo print barely needs). */}
      {references.length > 0 ? <>{referenceSection}{markSection}</> : <>{markSection}{referenceSection}</>}
      <div className="relative py-1.5">
        {/* Raw tool/model identifiers, planner spending limit, and full setup terms live inside this disclosure. */}
        <details data-general-image-shared="true" className="group w-full">
          <summary className="focus-ring ask-focus-ring mr-28 inline-flex min-h-7 cursor-pointer list-none items-center gap-1.5 rounded-[6px] px-1.5 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11 [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden="true" strokeWidth={1.5} absoluteStrokeWidth className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" />
            <AskGlyph name="engine" size={14} className="shrink-0" />
            {COPY.whatLeavesDevice}
          </summary>
          <div className="grid gap-2 pb-2 pt-1 text-[11px] leading-4 text-secondary">
            {worker ? <p className="break-words">{generalImageWorkerSummary(worker)}</p> : null}
            {service && rawServiceName ? <p data-general-image-shared-service="true" className="break-words">{
              service.provider === 'agy' ? COPY.sharedImageServiceAgyDetail(rawServiceName) :
              cropFirst && wholePhoto === 'asks-first' && wholePhotoCallFitsServiceCeiling(service) && effectiveRequiredHoldMicros > 0 && effectiveRequiredHoldMicros <= minSingleImageHoldMicros
                ? COPY.sharedImageServiceRegionalDetail(rawServiceName, generalImageMoney(effectiveRequiredHoldMicros), generalImageMoney(minSingleImageHoldMicros))
                : COPY.sharedImageServiceDetail(rawServiceName, generalImageMoney(service.maxCostMicrosPerCall))
            }</p> : null}
            {approvedReferenceNames.length > 0 ? <p data-general-image-shared-approved-references="true" className="break-words">{COPY.sharedApprovedReferences(serviceLabel, approvedReferenceNames)}</p> : null}
            {unapprovedReferenceNames.length > 0 ? <p data-general-image-shared-unapproved-references="true" className="break-words">{COPY.sharedUnapprovedReferences(unapprovedReferenceNames)}</p> : null}
            <p>{COPY.noSharing}</p>
            <p>{COPY.modelSharing}</p>
            {extra.includes('looks') ? <p>{COPY.savedLooksSharing}</p> : null}
            {extra.includes('earlier-edits') ? <p>{COPY.earlierEditsSharing}</p> : null}
            {routing ? <p className="break-words">{routing}</p> : null}
            <p>{COPY.previewsMeaning}</p>
            <p>{imageServiceActive ? COPY.imageServiceOn : COPY.imageServiceOff}</p>
            {imageServiceActive ? <p>{SETUP_COPY.imageServicesMeaning}</p> : null}
            <p data-general-image-shared-model-limit="true">{COPY.plannerSpendingLimit(generalImageModelMoney(maxModelCostMicros))}</p>
            <p>{SETUP_COPY.modelCostMeaning}</p>
          </div>
        </details>
        <button type="button" className={`${QUIET_CONTROL_CLASS} absolute right-0 top-1.5`} disabled={sending} onClick={onMoreOptions}>{COPY.moreOptions}</button>
      </div>
    </div>
    <footer ref={footerRef}
      data-general-image-send-footer="true"
      className="sticky -bottom-3 z-10 grid min-w-0 grid-cols-1 gap-2 rounded-b-panel border-t border-border bg-panel-raised px-3 pb-3 pt-2.5 shadow-[0_-6px_14px_-6px_var(--shadow-raised)]"
    >
      {connected ? (
        <div data-general-image-send-recipient="true" className="grid min-w-0 grid-cols-1 gap-1.5 text-[12px] leading-4">
          {worker.workerId === REPLAY_ENGINE_WORKER_ID ? <p data-general-image-send-stand-in="true" className="break-words font-semibold text-primary">{COPY.standIn}</p> : null}
          <div data-general-image-send-recipient-row="planner" className="grid min-w-0 gap-0.5">
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5"><span className="font-semibold text-primary">{COPY.plannerRecipientLabel}</span>{recipients.plannerName ? <span data-general-image-send-recipient-name="true" className="min-w-0 break-words text-[11px] text-secondary">{recipients.plannerName}</span> : null}{recipients.plannerCost ? <span data-general-image-send-planner-cost="true" className="text-[11px] text-secondary">{recipients.plannerCost}</span> : null}</p>
            {/* The other button's sentence is laid out unseen in the same cell, so the row and the Send buttons never move. */}
            <p data-general-image-send-planner-recipient={wordsOnlyChoice ? 'words-only' : 'with-preview'} data-other-choice={wordsOnlyChoice ? recipients.plannerSentence : recipients.plannerWordsOnlySentence}
              className="grid min-w-0 break-words text-secondary after:invisible after:min-w-0 after:[grid-area:1/1] after:content-[attr(data-other-choice)]"><span className="min-w-0 [grid-area:1/1]">{wordsOnlyChoice ? recipients.plannerWordsOnlySentence : recipients.plannerSentence}</span></p>
            {plannerAdds ? <p className="min-w-0 break-words text-[11px] text-secondary">{plannerAdds}</p> : null}
          </div>
          {recipients.imageServiceSentence ? <div data-general-image-send-recipient-row="image-service" className="grid min-w-0 gap-0.5">
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5"><span className="font-semibold text-primary">{COPY.imageServiceRecipientLabel}</span>{recipients.imageServiceName ? <span data-general-image-send-recipient-name="true" className="min-w-0 break-words text-[11px] text-secondary">{recipients.imageServiceName}</span> : null}</p>
            <p data-general-image-send-service-recipient="true" className="min-w-0 break-words text-secondary">{recipients.imageServiceSentence}</p>
          </div> : null}
        </div>
      ) : problemBlocks && engineProblem ? (
        <p role="status" data-general-image-send-engine-problem="blocking" className="break-words text-[12px] leading-4 text-primary">{engineProblemSentence(engineProblem)}</p>
      ) : modelMissing ? (
        <p role="status" className="grid gap-0.5 text-[12px] leading-4 text-secondary">
          <span>{ENGINE_CONNECTION_COPY.modelMissing}</span><span>{ENGINE_CONNECTION_COPY.providerSetup}</span>
        </p>
      ) : null}
      {problemBlocks && engineProblem ? <EngineProblemFixRow problem={engineProblem} blocking={true} /> : null}
      {connected && engineProblem ? <p role="status" data-general-image-send-engine-problem="warning" className="break-words text-[12px] leading-4 text-primary">{engineProblemSentence(engineProblem)}</p> : null}
      {connected && engineProblem ? <EngineProblemFixRow problem={engineProblem} blocking={false} /> : null}
      {connected && worker.imageProviderRefusal ? <p role="status" className="break-words text-[12px] leading-4 text-primary">
        {PROVIDER_REFUSAL_COPY.declined(worker.imageProviderRefusal)} {PROVIDER_REFUSAL_COPY.next(service?.provider)}
      </p> : null}
      {blockedReason ? <p className="text-[11px] leading-4 text-secondary">{blockedReason}</p> : null}
      {/* Said once, beside the greyed Send buttons, so the reason and its fix are never scrolled out under the footer. */}
      {allowanceTooLow ? <div data-general-image-allowance-fix="true" role="status" className="grid gap-1.5 rounded bg-warn-surface p-2 text-[11px] leading-4 text-primary">
        <p>{rememberedAllowance
          ? COPY.rememberedAllowanceTooLow(generalImageMoney(maxImageCostMicros), generalImageMoney(effectiveRequiredHoldMicros))
          : COPY.allowanceTooLow(generalImageMoney(maxImageCostMicros), generalImageMoney(effectiveRequiredHoldMicros))}</p>
        {onMaxImageCostMicrosChange ? <button type="button" data-general-image-raise-allowance="true" className={`${QUIET_CONTROL_CLASS} w-fit`} disabled={sending} onClick={() => onMaxImageCostMicrosChange(effectiveRequiredHoldMicros)}>{COPY.raiseLimitTo(generalImageMoney(effectiveRequiredHoldMicros))}</button> : null}
      </div> : null}
      {stopNotice ? <p role="status" data-general-image-send-stopped="true" className="break-words text-[12px] leading-4 text-primary">{stopNotice}</p> : null}
      {/* Marked so the thread's Latest pill never sits between Send with Photo and the words-only choice. */}
      <div data-ask-pill-avoid="true" className="grid gap-1">
        <button type="button" data-general-image-send-primary={flatSend ? 'waiting' : 'ready'} className={flatSend ? FLAT_WAITING_CLASS : `${ASK_PRIMARY_CLASS} w-full`} disabled={disabled} onClick={() => send(true)}>
          {flatSend ? <>
            <span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={SPIN_WORKING} ask={true} /></span>
            <span>{sending ? COPY.sending : COPY.connecting}</span>
          </> : COPY.sendWithPhoto}
        </button>
        {/* The live region sits outside the disabled button so screen readers announce the wait once, reliably. */}
        <span role="status" data-general-image-send-wait-status="true" className="sr-only">{flatSend ? (sending ? COPY.sending : COPY.connecting) : ''}</span>
        <button
          type="button"
          data-general-image-send-without-preview="true"
          className="btn btn-ghost focus-ring ask-focus-ring mo-press justify-self-center rounded px-2 py-1 text-[12px] font-medium leading-4 text-secondary hover:bg-button-fill hover:text-primary"
          disabled={disabled}
          onPointerEnter={() => setWordsOnlyChoice(true)}
          onPointerLeave={() => setWordsOnlyChoice(false)}
          onFocus={() => setWordsOnlyChoice(true)}
          onBlur={() => setWordsOnlyChoice(false)}
          onClick={() => send(false)}
        >
          {COPY.sendWithoutPhoto}
        </button>
      </div>
    </footer>
  </section>;
}
