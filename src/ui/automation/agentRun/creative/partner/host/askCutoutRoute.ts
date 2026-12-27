import { readBackgroundFrameCompoundV1, readBackgroundReplacementRequestV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { readLocalFrameRequest } from '@/lib/automation/generalImage/localFrameRequest';

/** A new or no background, alone or with a square frame: Ask drafts it in its own bar, with its own cut-out. */
export const askCutoutServedOnDevice = (text: string): boolean =>
  readBackgroundReplacementRequestV1(text) !== null || readBackgroundFrameCompoundV1(text) !== null;

/** Frames Ask has no draft for (4:5, a margin in pixels), and frames alone, stay on the frame card. */
export const askFrameGoesToCard = (text: string): boolean => readLocalFrameRequest(text) !== null && !askCutoutServedOnDevice(text);
