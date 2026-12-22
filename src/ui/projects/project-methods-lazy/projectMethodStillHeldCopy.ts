import type { ProjectMethodReviewOverride } from '@/lib/automation/project/jobs/projectMethodTypes';
import { NEED_YOU_REASON_COPY } from '@/ui/projects/catalogue-flow/needYouCopy';
import { classifyNeedCheckRow } from './projectMethodNeedCheckModel';
import type { ReviewStillHeld } from './projectMethodReviewResolve';

/** One photo's reason, for Review and for the same press on the project page (needYouChoicesCopy.ts), or null when what came back does not say. */
export function reasonWords(override: ProjectMethodReviewOverride, why: ReviewStillHeld): string | null {
  if (why === 'photo-changed') return 'Edited since the run';
  if (why === 'photo-unreadable') return 'Photo could not be read';
  if (why === 'no-smaller-size') return 'No smaller size fits this look';
  if (typeof why === 'string') return null;
  const kind = classifyNeedCheckRow({ ordinal: 0, documentRefId: '', state: 'needs-check', reason: null, failure: { failures: why } });
  if (kind === 'other-check') return null;
  if (kind !== 'would-enlarge') return NEED_YOU_REASON_COPY[kind].label;
  return override === 'keep-size' ? 'Product too small at its own size'
    : override === 'smaller-result' ? 'Product too small even for a smaller result' : NEED_YOU_REASON_COPY[kind].label;
}

/**
 * Why the photos a press left behind got no draft: one reason alone, or each with its number of photos. A photo whose
 * reason is not known is counted as such, so the numbers always add up to the photos left. Empty when none is known.
 */
export function stillHeldWords(override: ProjectMethodReviewOverride, left: number, why: readonly ReviewStillHeld[] = []): string {
  const counts = new Map<string, number>();
  let known = 0;
  for (const one of why) {
    const words = reasonWords(override, one);
    if (words === null) continue;
    known += 1;
    counts.set(words, (counts.get(words) ?? 0) + 1);
  }
  if (known === 0) return '';
  if (known < left) counts.set('Reason not known', left - known);
  return [...counts].map(([words, count]) => counts.size === 1 ? words : `${words} (${count})`).join(', ');
}

/** The sentence a group press adds after what it made: how many photos got no draft, and why where that is known. */
export function noDraftLine(override: ProjectMethodReviewOverride, made: number, total: number, why?: readonly ReviewStillHeld[]): string {
  const left = total - made;
  if (left <= 0) return '';
  const words = stillHeldWords(override, left, why);
  if (made > 0) return ` ${left} got no draft${words ? `: ${words}` : ''}.`;
  return words ? ` ${words}.` : '';
}
