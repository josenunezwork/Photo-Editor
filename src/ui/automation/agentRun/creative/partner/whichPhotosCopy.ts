import type { NamedPhotos } from '@/lib/automation/agent/creativePartner/photoSet/namedPhotos';

export const WHICH_PHOTOS_COPY = {
  question: ({ things, except, ids, total }: NamedPhotos) => ids.length === 0 ? `I can’t tell the ${things} by the photos’ names. Select them on the page and ask again, or change all ${total}?`
    : except ? `Without the ${things}, that is ${ids.length} of the ${total} photos. Change only these?`
      : `${ids.length} of the ${total} photos ${ids.length === 1 ? 'is' : 'are'} named for the ${things}. Change only ${ids.length === 1 ? 'this one' : 'these'}?`,
  only: (count: number) => count === 1 ? 'Only This One' : `Only These ${count}`,
  all: (count: number) => `All ${count}`,
  more: (count: number) => `+${count}`,
  stop: 'Stop',
  stopped: 'Stopped. No photo was changed.',
};
