import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';

/**
 * The one line a partial result shows outside Details: how much of the request is done and what is left. A requirement
 * counts as done when the selected result meets it or the request already recorded it met or kept; with no requirements
 * the engine's unmet findings are what is left. Null when nothing is left to name.
 */
export function generalImagePartialProgressLine(view: GeneralImageTaskView, selected: GeneralImageCandidate | null): string | null {
  if (view.phase !== 'partial') return null;
  const done = (id: string, status: string) => status === 'met' || status === 'kept' || (selected?.metRequirementIds.includes(id) ?? false);
  const left = view.requirements.filter(requirement => !done(requirement.id, requirement.status)).map(requirement => requirement.text.trim()).filter(Boolean);
  if (view.requirements.length > 0) {
    return left.length ? ACTION_COPY.partialProgress(view.requirements.length - left.length, view.requirements.length, left.join('; ')) : null;
  }
  const unmet = view.unmet.map(text => text.trim()).filter(Boolean);
  return unmet.length ? ACTION_COPY.partialLeft(unmet.join('; ')) : null;
}
