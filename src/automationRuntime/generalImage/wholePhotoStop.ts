import { capturedPhotoShare } from '@/lib/automation/generalImage/capturedPhotoShare';
import { isWholePhotoEngineRegionCoverage } from '@/lib/automation/generalImage/editScope';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { sentPhotoShare } from '@/lib/automation/generalImage/sentPhotoShare';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageCapture, GeneralImageImageServiceDescriptor, GeneralImageServiceRequest, GeneralImageTaskInput } from '@/lib/automation/generalImage/types';

type MarkInput = Pick<GeneralImageTaskInput, 'assets' | 'areaEdit' | 'areaOrigin' | 'canonicalRegion' | 'canonicalRegionKey' | 'startedFromMarkedArea'>;
type TurnInput = MarkInput & Pick<GeneralImageTaskInput, 'binding' | 'sourceKey'>;

/** The turn must stop and ask before the whole photo goes to the image service; the run that catches it asks. */
export class WholePhotoConsentRequiredError extends Error {
  constructor() {
    super(PIXEL_LOCK_COPY.wholePhotoHoldHeadline);
  }
}

/** How much of the photo this turn's own source picture shows. */
export const sourcePhotoShare = (input: Pick<GeneralImageTaskInput, 'assets'>): number => capturedPhotoShare(input.assets.find(asset => asset.role === 'source'));
const markOf = (input: MarkInput) => input.assets.find(asset => asset.role === 'mask') ?? null;

/**
 * Whether the person started this work for an area they marked; it stays true when a later turn drops that area. An area
 * the engine found or made is not one. Older state without an origin is read as the person's mark.
 */
export function startedForMarkedArea(input: MarkInput): boolean {
  return input.startedFromMarkedArea === true || input.areaOrigin !== 'engine'
    && Boolean(input.areaEdit || input.canonicalRegion || input.canonicalRegionKey || markOf(input));
}

/** What a later turn keeps of the mark when it goes on from a fresh capture of the photo. */
export function carriedMark(input: MarkInput, capture: GeneralImageCapture): Pick<GeneralImageTaskInput, 'startedFromMarkedArea'> {
  const marked = startedForMarkedArea(input) || startedForMarkedArea({
    assets: capture.selectionMask ? [capture.selectionMask] : [], areaEdit: Boolean(capture.areaEdit), areaOrigin: capture.areaOrigin ?? input.areaOrigin,
    canonicalRegion: capture.canonicalRegion, canonicalRegionKey: capture.canonicalRegionKey,
  });
  return marked ? { startedFromMarkedArea: true } : {};
}

/**
 * The pictures of a later turn on work the person marked an area for. The turn still sends that area, though the person may
 * have cleared the mark since or marked another spot. Its mask then goes as `kept-area`, not as the canvas's `selection`,
 * because the brief calls the area of a `selection` what the person marked (`turnBrief/markBrief.ts`).
 */
export async function assetsAsMarkedNow({ assets, canonicalRegion }: MarkInput, canvas: Pick<GeneralImageCanvasPort, 'isMarkedNow'>): Promise<readonly GeneralImageAsset[]> {
  const markedNow = Boolean(canonicalRegion && await canvas.isMarkedNow?.(canonicalRegion));
  const [from, to] = markedNow ? ['kept-area', 'selection'] : ['selection', 'kept-area'];
  return assets.map(asset => (asset.role === 'mask' && asset.id === from ? { ...asset, id: to } : asset));
}

/** The turn, photo, mark and service a yes was given for. */
interface AgreedState {
  readonly input: TurnInput;
  readonly service: string | null;
  readonly turn: string | null;
}
const stateOf = (input: TurnInput, service: GeneralImageImageServiceDescriptor | null | undefined, turn: string | null): AgreedState =>
  ({ input, service: service ? JSON.stringify([service.provider, service.model, service.executionRevision, service.maxCostMicrosPerCall]) : null, turn });

/** Proof that two states are the same one. A photo is known by its document state and its key, or by being the very same picture held by the turn. */
function sameState(agreed: AgreedState, now: AgreedState): boolean {
  const a = agreed.input, b = now.input;
  const photo = (input: TurnInput) => input.assets.find(asset => asset.role === 'source');
  const sameBinding = a.binding === null || b.binding === null ? a.binding === b.binding
    : a.binding.documentId === b.binding.documentId && a.binding.revision === b.binding.revision && a.binding.generation === b.binding.generation;
  const samePhoto = photo(a) !== undefined && photo(a) === photo(b)
    || a.binding !== null && a.sourceKey !== null && a.sourceKey === b.sourceKey;
  const sameMark = (a.canonicalRegionKey ?? null) === (b.canonicalRegionKey ?? null) && markOf(a)?.rgbaBase64 === markOf(b)?.rgbaBase64;
  return agreed.service !== null && agreed.service === now.service && agreed.turn !== null && agreed.turn === now.turn && sameBinding && samePhoto && sameMark;
}

/**
 * Whether the person agreed to send the whole photo, and the one decision that reads it (`needsClick`). It measures what
 * would be sent and never what it costs: a cap, a hold or a free call slot says nothing about consent. Only the two
 * choices that name the whole photo call `agree`; an answer, Send, Resume or Continue agrees to a hold and not to this.
 */
export function createWholePhotoConsent(ports: Readonly<{
  input: () => TurnInput | null;
  service: () => GeneralImageImageServiceDescriptor | null | undefined;
  /** The task and the turn in it. Whatever the person starts next is another turn; a second call or a repair the engine makes by itself is not. */
  turn: () => string | null;
}>) {
  let agreed = null as AgreedState | null;
  return {
    reset() { agreed = null; },
    agree() {
      const input = ports.input();
      agreed = input && stateOf(input, ports.service(), ports.turn());
    },
    /**
     * True when this request may not leave yet: the person marked an area, and the pictures of this request together show
     * nearly the whole photo. The answer is "ask" unless an earlier yes is proven to be about this turn, photo, mark and service.
     * agy bills nothing, so the hold that stops a Gemini call beside an area never stops it. It asks here instead, beside
     * any area, whoever found it, and for every call that is not a crop.
     */
    needsClick(request: GeneralImageServiceRequest): boolean {
      const input = ports.input();
      const agy = request.imageService?.provider === 'agy';
      if (!input || !startedForMarkedArea(agy ? { ...input, areaOrigin: 'person' } : input)) return false;
      if (agreed && sameState(agreed, stateOf(input, request.imageService, ports.turn()))) return false;
      return agy && request.cropOnly !== true || isWholePhotoEngineRegionCoverage(sentPhotoShare(request, sourcePhotoShare(input)));
    },
  };
}
