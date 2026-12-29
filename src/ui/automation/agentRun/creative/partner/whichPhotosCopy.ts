import type { NamedPhotos } from '@/lib/automation/agent/creativePartner/namedPhotos';
import { countNoun } from '@/lib/shell/copyFormat';

export const WHICH_PHOTOS_COPY = {
  question: ({ things, except, ids, total }: NamedPhotos) => ids.length === 0 ? `I can’t tell the ${things} by the photos’ names. Select them on the page and ask again, or change all ${total}?`
    : except ? `Without the ${things}, that is ${ids.length} of the ${countNoun(total, 'photo')}. Change only these?`
      : `By their names, I found the ${things} in ${ids.length} of the ${countNoun(total, 'photo')}. Change only ${ids.length === 1 ? 'this one' : 'these'}?`,
  only: (count: number) => count === 1 ? 'Only This One' : `Only These ${count}`,
  all: (count: number) => `All ${count}`,
  more: (count: number) => `+${count}`,
  /** Said with the question while drafts of an earlier wish are open: a new set takes their place. */
  discards: (drafts: number) => `That discards ${countNoun(drafts, 'unkept draft')}.`,
  stop: 'Stop',
  stopped: 'Stopped. No photo was changed.',
};
