import { areaCropPhotoShare, isWholePhotoEngineRegionCoverage } from '@/lib/automation/generalImage/editScope';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { sentPhotoShare } from '@/lib/automation/generalImage/sentPhotoShare';
import type { GeneralImageCapture, GeneralImageImageServiceDescriptor, GeneralImageServiceRequest, GeneralImageTaskInput } from '@/lib/automation/generalImage/types';

type MarkInput = Pick<GeneralImageTaskInput, 'assets' | 'areaEdit' | 'areaOrigin' | 'canonicalRegion' | 'canonicalRegionKey' | 'startedFromMarkedArea'>;
type TurnInput = MarkInput & Pick<GeneralImageTaskInput, 'binding' | 'sourceKey' | 'sourcePhotoShare'>;

/** The turn must stop and ask before the whole photo goes to the image service; the run that catches it asks. */
export class WholePhotoConsentRequiredError extends Error {
  constructor() {
    super(PIXEL_LOCK_COPY.wholePhotoHoldHeadline);
  }
}

const markOf = (input: MarkInput) => input.assets.find(asset => asset.role === 'mask') ?? null;

/**
 * Whether the person started this work for an area they marked; it stays true when a later turn drops that area. An area
 * the engine found or made is not one. Older state without an origin is read as the person's mark.
 */
export function startedForMarkedArea(input: MarkInput): boolean {
  return input.startedFromMarkedArea === true || input.areaOrigin !== 'engine'
    && Boolean(input.areaEdit || input.canonicalRegion || input.canonicalRegionKey || markOf(input));
}

/** What a later turn keeps of the mark and of the size of the crop when it goes on from a fresh capture of the photo. */
export function carriedMark(input: MarkInput, capture: GeneralImageCapture): Pick<GeneralImageTaskInput, 'startedFromMarkedArea' | 'sourcePhotoShare'> {
  const marked = startedForMarkedArea(input) || startedForMarkedArea({
    assets: capture.selectionMask ? [capture.selectionMask] : [], areaEdit: Boolean(capture.areaEdit), areaOrigin: capture.areaOrigin ?? input.areaOrigin,
    canonicalRegion: capture.canonicalRegion, canonicalRegionKey: capture.canonicalRegionKey,
  });
  return { ...(marked ? { startedFromMarkedArea: true as const } : {}), sourcePhotoShare: areaCropPhotoShare(capture.areaEdit) };
}

/** The photo, mark, service and kept results a yes was given for. */
interface AgreedState {
  readonly input: TurnInput;
  readonly service: string | null;
  readonly keeps: number;
}
const stateOf = (input: TurnInput, service: GeneralImageImageServiceDescriptor | null | undefined, keeps: number): AgreedState =>
  ({ input, service: service ? JSON.stringify([service.provider, service.model, service.executionRevision, service.maxCostMicrosPerCall]) : null, keeps });

/** Proof that two states are the same one. A photo is known by its document state and its key, or by being the very same picture held by the turn. */
function sameState(agreed: AgreedState, now: AgreedState): boolean {
  const a = agreed.input, b = now.input;
  const photo = (input: TurnInput) => input.assets.find(asset => asset.role === 'source');
  const sameBinding = a.binding === null || b.binding === null ? a.binding === b.binding
    : a.binding.documentId === b.binding.documentId && a.binding.revision === b.binding.revision && a.binding.generation === b.binding.generation;
  const samePhoto = photo(a) !== undefined && photo(a) === photo(b)
    || a.binding !== null && a.sourceKey !== null && a.sourceKey === b.sourceKey;
  const sameMark = (a.canonicalRegionKey ?? null) === (b.canonicalRegionKey ?? null) && markOf(a)?.rgbaBase64 === markOf(b)?.rgbaBase64;
  return agreed.service !== null && agreed.service === now.service && agreed.keeps === now.keeps && sameBinding && samePhoto && sameMark;
}

/**
 * Whether the person agreed to send the whole photo, and the one decision that reads it (`needsClick`). It measures what
 * would be sent and never what it costs: a cap, a hold or a free call slot says nothing about consent. Only the two
 * choices that name the whole photo call `agree`; an answer, Send, Resume or Continue agrees to a hold and not to this.
 */
export function createWholePhotoConsent(ports: Readonly<{
  input: () => TurnInput | null;
  service: () => GeneralImageImageServiceDescriptor | null | undefined;
  /** How many results the task has kept. */
  keeps: () => number;
}>) {
  let agreed = null as AgreedState | null;
  return {
    reset() { agreed = null; },
    agree() {
      const input = ports.input();
      agreed = input && stateOf(input, ports.service(), ports.keeps());
    },
    /**
     * True when this request may not leave yet: the person marked an area, and the pictures of this request together show
     * nearly the whole photo. The answer is "ask" unless an earlier yes is proven to be about this photo, mark and service.
     */
    needsClick(request: GeneralImageServiceRequest): boolean {
      const input = ports.input();
      if (!input || !startedForMarkedArea(input)) return false;
      if (agreed && sameState(agreed, stateOf(input, request.imageService, ports.keeps()))) return false;
      return isWholePhotoEngineRegionCoverage(sentPhotoShare(request, input.sourcePhotoShare ?? 1));
    },
  };
}
