import {
  readBackgroundFrameCompoundV1,
  readBackgroundReplacementRequestV1,
} from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { readLocalFrameRequest } from '@/lib/automation/generalImage/localFrameRequest';

export const ASK_CUTOUT_ROUGH_RIM_NOTE = 'The rim is rough without the subject finder.';

/**
 * Whether Ask handles this background / cutout / framed-cutout request on the device through
 * its own subject cutout pipeline (never handing off to the image engine card).
 */
export function askCutoutServedOnDevice(text: string): boolean {
  return readBackgroundReplacementRequestV1(text) !== null
    || readBackgroundFrameCompoundV1(text) !== null
    || readLocalFrameRequest(text)?.background !== null && readLocalFrameRequest(text) !== null;
}

/**
 * Whether a `readLocalFrameRequest` wish still belongs on the classical local-frame card.
 * Any request that changes or removes the background stays in Ask's own bar with the subject
 * finder and outline chooser — never the engine card or its error banner.
 */
export function askFrameGoesToLocalEngine(text: string): boolean {
  const request = readLocalFrameRequest(text);
  if (!request || request.background !== null) return false;
  return request.ratio !== null
    || request.marginPixels !== null
    || (request.size !== null && request.size.width !== request.size.height);
}

/** Appends the rough-rim note once when the classical plain-wall fallback answered without the subject finder. */
export function withAskRoughRimNote(replyText: string, roughRim: boolean): string {
  if (!roughRim || !replyText || replyText.includes(ASK_CUTOUT_ROUGH_RIM_NOTE)) return replyText;
  return `${replyText} ${ASK_CUTOUT_ROUGH_RIM_NOTE}`;
}
