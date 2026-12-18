import type { PageChoice } from './catalogueResolveGroup';

const stillNeedYou = (count: number) => count > 0 ? ` ${count} still ${count === 1 ? 'needs' : 'need'} you.` : '';

/** Copy for the "Too small" group's Keep Own Size and Smaller Result buttons on the project page. */
export const NEED_YOU_CHOICES_COPY = Object.freeze({
  keepOwnSize: (count: number) => `Keep Own Size (${count})`,
  smallerResult: (count: number) => `Smaller Result (${count})`,
  working: 'Working…',
  busyRefusal: 'Wait for the last choice to finish',
  nothingMade: 'No draft could be made. These photos still need you.',
  done: (choice: PageChoice, made: number, stillNeed: number): string => {
    if (made === 0) return NEED_YOU_CHOICES_COPY.nothingMade;
    const made1 = choice === 'keep-size'
      ? (made === 1 ? '1 draft made at its own size.' : `${made} drafts made at their own size.`)
      : (made === 1 ? '1 smaller draft made.' : `${made} smaller drafts made.`);
    return made1 + stillNeedYou(stillNeed);
  },
});
