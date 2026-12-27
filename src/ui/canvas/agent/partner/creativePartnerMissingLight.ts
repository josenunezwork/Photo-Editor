import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentPlacedStepV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { isBrightEnough } from '@/lib/automation/agent/creativePartner/measuredEnhancement';
import { readMeasuredWish } from '@/lib/automation/agent/creativePartner/namedProblems';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { sideInShade } from '@/lib/automation/agent/creativePartner/sideShade';
import { withDraftExposure } from './creativePartnerPhotoStatistics';

/** "One side is too dark": the words alone, about the whole photo. */
export const saysOneSideIsDark = (text: string): boolean => readMeasuredWish(text) === 'even';

/** The photo says which side lies in shade, and how much light it lacks. Said again, that side gets one step more. Null when no side does. */
export function sideShadeStep(text: string, sample: Parameters<typeof sideInShade>[0] | null | undefined, graph: CreativeAssignmentGraphV1,
  placeOf: (regionId: string) => string | null): CreativeAssignmentPlacedStepV1 | null {
  const shade = sample ? sideInShade(sample) : null;
  if (!shade) return null;
  const given = graph.operations.some(operation => operation.kind === 'exposure' && operation.scope.kind === 'region' && placeOf(operation.scope.regionId) === shade.side);
  // Quarter stops: Ask refuses an amount that is no whole number of thousandths.
  return { text, placed: { look: given ? 'a bit brighter' : `brighter by ${Math.round(shade.stops * 4) / 4} stops`, wording: text, target: shade.side } };
}

/** "It's too dark" about a photo that is bright all over. */
export function askedForLightItHas(text: string, stats: PhotoStatistics | null, graph: CreativeAssignmentGraphV1): boolean {
  const seen = readMeasuredWish(text) === 'light' ? withDraftExposure(stats, graph) : null;
  return seen !== null && isBrightEnough(seen);
}
