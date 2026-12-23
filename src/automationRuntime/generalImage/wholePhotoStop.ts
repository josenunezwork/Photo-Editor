import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import type { GeneralImageServiceRequest, GeneralImageTaskInput } from '@/lib/automation/generalImage/types';

type TurnInput = Pick<GeneralImageTaskInput, 'assets' | 'areaEdit' | 'canonicalRegion' | 'canonicalRegionKey' | 'startedFromMarkedArea' | 'sourceKey'>;

/** The turn must stop and ask before the whole photo goes to the image service; the run that catches it asks. */
export class WholePhotoConsentRequiredError extends Error {
  constructor() {
    super(PIXEL_LOCK_COPY.wholePhotoHoldHeadline);
  }
}

/** Whether the person started this work for a marked area; it stays true when a later turn drops an area that covers the whole photo. */
export function startedForMarkedArea(input: TurnInput): boolean {
  return Boolean(input.areaEdit || input.startedFromMarkedArea || input.canonicalRegion || input.canonicalRegionKey
    || input.assets.some(asset => asset.role === 'mask'));
}

/**
 * Whether the person agreed to send the whole photo, and the one decision that reads it (`needsClick`). It looks at what
 * would be sent and never at what it costs: a cap, a hold or a free call slot says nothing about consent. Only the two
 * choices that name the whole photo call `agree`; an answer, Send, Resume or Continue agrees to a hold and not to this.
 */
export function createWholePhotoConsent(input: () => TurnInput | null) {
  let agreedFor = null as Readonly<{ sourceKey: string | null; area: string | null }> | null;
  return {
    reset() { agreedFor = null; },
    agree() {
      const current = input();
      agreedFor = current && { sourceKey: current.sourceKey, area: current.canonicalRegionKey ?? null };
    },
    /**
     * True when this request may not leave yet. `cropOnly` is the one request the engine refuses rather than send with
     * more than a crop around the mask; an ordinary masked request may carry the whole photo. A yes counts for the photo
     * and area it was given for, also after the area is dropped because it covers the whole photo.
     */
    needsClick(request: Pick<GeneralImageServiceRequest, 'cropOnly'>): boolean {
      const current = input();
      if (request.cropOnly === true || !current || !startedForMarkedArea(current)) return false;
      const area = current.canonicalRegionKey ?? null;
      return !agreedFor || agreedFor.sourceKey !== current.sourceKey || area !== null && area !== agreedFor.area;
    },
  };
}
