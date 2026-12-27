import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentPlacedStepV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { isBrightEnough } from '@/lib/automation/agent/creativePartner/measuredEnhancement';
import { readMeasuredWish } from '@/lib/automation/agent/creativePartner/namedProblems';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { sideInShade } from '@/lib/automation/agent/creativePartner/sideShade';
import { withDraftExposure } from './creativePartnerPhotoStatistics';

/** "One side is too dark": the words alone, about the whole photo. */
export const saysOneSideIsDark = (text: string): boolean => readMeasuredWish(text) === 'even';

/** The photo small, each pixel the mean of what it covers, so that grain does not hide the shade's edge. Null where it cannot be read. */
export async function shadeSample({ renderer, document }: Readonly<{ renderer: Compositor; document: Document }>, signal: AbortSignal) {
  try { return typeof renderer.captureCompositeSampleAsync === 'function' ? await renderer.captureCompositeSampleAsync(document, 512, signal, undefined, true) : null; } catch { return null; }
}

/** A side in shade: the step that lights it, and where that light goes. Without `mask` the side has its light already and gets one step more. */
export interface SideShadeStep {
  readonly step: CreativeAssignmentPlacedStepV1;
  readonly side: 'left' | 'right';
  readonly mask: ((width: number, height: number) => Uint8Array) | null;
}

/** The photo says which side lies in shade, how much light it lacks and how the shade runs out. Null when no side does. */
export function sideShadeStep(text: string, sample: Parameters<typeof sideInShade>[0] | null | undefined, graph: CreativeAssignmentGraphV1,
  placeOf: (regionId: string) => string | null): SideShadeStep | null {
  const shade = sample ? sideInShade(sample) : null;
  // The person has named the other side: that one is dark for a reason of its own.
  if (!shade || (/\b(?:left|right)\b/iu.exec(text)?.[0].toLowerCase() ?? shade.side) !== shade.side) return null;
  const given = graph.operations.some(operation => operation.kind === 'exposure' && operation.scope.kind === 'region' && placeOf(operation.scope.regionId) === shade.side);
  // Quarter stops: Ask refuses an amount that is no whole number of thousandths. The mask takes off what is too much.
  const stops = Math.ceil(shade.stops * 4) / 4;
  return { side: shade.side, mask: given ? null : (width, height) => shade.mask(width, height, stops),
    step: { text, placed: { look: given ? 'a bit brighter' : `brighter by ${stops} stops`, wording: text, target: shade.side } } };
}

/** "It's too dark" about a photo that is bright all over. */
export function askedForLightItHas(text: string, stats: PhotoStatistics | null, graph: CreativeAssignmentGraphV1): boolean {
  const seen = readMeasuredWish(text) === 'light' ? withDraftExposure(stats, graph) : null;
  return seen !== null && isBrightEnough(seen);
}
