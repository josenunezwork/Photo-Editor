import { NEED_YOU_REASON_COPY } from '@/ui/projects/catalogue-flow/needYouCopy';
import { classifyNeedCheckRow } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import type { PageChoice, PageResolveOutcome } from './catalogueResolveGroup';

type Why = NonNullable<PageResolveOutcome['why']>[number];

const stillNeedYou = (count: number) => count > 0 ? ` ${count} still ${count === 1 ? 'needs' : 'need'} you.` : '';

/** One photo's reason in a few words, or null when what came back does not say. */
function reasonWords(choice: PageChoice, why: Why): string | null {
  if (why === 'photo-changed') return 'Edited since the run';
  if (why === 'photo-unreadable') return 'Photo could not be read';
  if (why === 'no-smaller-size') return 'No smaller size fits this look';
  if (typeof why === 'string') return null;
  const kind = classifyNeedCheckRow({ ordinal: 0, documentRefId: '', state: 'needs-check', reason: null, failure: { failures: why } });
  if (kind === 'other-check') return null;
  if (kind !== 'would-enlarge') return NEED_YOU_REASON_COPY[kind].label;
  return choice === 'keep-size' ? 'Product too small at its own size' : 'Product too small even for a smaller result';
}

/** Why a press made nothing: one reason alone, or each with its number of photos. Empty when any photo's is unknown. */
function whyNothing(choice: PageChoice, why: readonly Why[] = []): string {
  const counts = new Map<string, number>();
  for (const one of why) {
    const words = reasonWords(choice, one);
    if (words === null) return '';
    counts.set(words, (counts.get(words) ?? 0) + 1);
  }
  if (counts.size === 0) return '';
  const list = [...counts].map(([words, count]) => counts.size === 1 ? words : `${words} (${count})`);
  return ` ${list.join(', ')}.`;
}

/** Copy for the "Too small" group's Keep Own Size and Smaller Result buttons on the project page. */
export const NEED_YOU_CHOICES_COPY = Object.freeze({
  keepOwnSize: (count: number) => `Keep Own Size (${count})`,
  smallerResult: (count: number) => `Smaller Result (${count})`,
  working: 'Working…',
  busyRefusal: 'Wait for the last choice to finish',
  nothingMade: (choice: PageChoice, count: number, why?: readonly Why[]) =>
    `No draft could be made.${whyNothing(choice, why)} ${count === 1 ? 'This photo still needs you.' : 'These photos still need you.'}`,
  done: (choice: PageChoice, made: number, stillNeed: number, why?: readonly Why[]): string => {
    if (made === 0) return NEED_YOU_CHOICES_COPY.nothingMade(choice, stillNeed, why);
    const made1 = choice === 'keep-size'
      ? (made === 1 ? '1 draft made at its own size.' : `${made} drafts made at their own size.`)
      : (made === 1 ? '1 smaller draft made.' : `${made} smaller drafts made.`);
    return made1 + stillNeedYou(stillNeed);
  },
});
