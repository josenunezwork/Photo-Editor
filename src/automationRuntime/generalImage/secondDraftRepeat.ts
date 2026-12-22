import { geminiRegionalMaskImageNeeded } from '@/lib/automation/generalImage/geminiMaskGate';
import type { PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RemovalMaskStyle } from './imageRouteAvailability';

/** What one paid removal asked for: its instruction, and its mask on the crop at `roi` of the photo. */
export interface PaidRemovalRequestMade {
  readonly prompt: string;
  readonly roi: PixelRect;
  readonly mask: Uint8Array;
  /** The removal's target on the same crop, when it travels beside the mask (the soft zone's core). */
  readonly target?: Uint8Array;
}

/** The size a prompt may state is the crop's, which the engine plans and writes again itself. */
const withoutSizes = (prompt: string) => prompt.replace(/\d+\s*[x×]\s*\d+/gu, '');

/** Whether two masks mark the same photo pixels with the same weight, whatever crop each lies on. */
function sameOnPhoto(first: Uint8Array, firstRoi: PixelRect, second: Uint8Array, secondRoi: PixelRect): boolean {
  let unmatched = 0;
  for (const value of first) if (value) unmatched += 1;
  for (let i = 0; i < second.length; i += 1) {
    const value = second[i]!;
    if (!value) continue;
    const x = secondRoi.x + i % secondRoi.width - firstRoi.x;
    const y = secondRoi.y + Math.floor(i / secondRoi.width) - firstRoi.y;
    if (x < 0 || y < 0 || x >= firstRoi.width || y >= firstRoi.height || first[y * firstRoi.width + x] !== value) return false;
    unmatched -= 1;
  }
  return unmatched === 0;
}

function namedInWords({ roi, mask }: PaidRemovalRequestMade): boolean {
  const rgba = new Uint8Array(mask.length * 4);
  mask.forEach((value, i) => { rgba[i * 4 + 3] = value; });
  return !geminiRegionalMaskImageNeeded('remove', rgba, roi.width, roi.height);
}

/**
 * Whether a second removal draft would buy the first request again. The engine plans its own crop from the mask and
 * writes that crop's size into the prompt, so neither the device's crop nor the stated size makes a request new: only
 * what the service is told to change does, and that depends on how this one is told (`style`).
 */
export function repeatsPaidRemovalRequest(first: PaidRemovalRequestMade, second: PaidRemovalRequestMade, style: RemovalMaskStyle): boolean {
  if (withoutSizes(first.prompt) !== withoutSizes(second.prompt)) return false;
  if (sameOnPhoto(first.mask, first.roi, second.mask, second.roi)) return true;
  if (style === 'target') return Boolean(first.target && second.target && sameOnPhoto(first.target, first.roi, second.target, second.roi));
  return style === 'words' && namedInWords(first) && namedInWords(second);
}
