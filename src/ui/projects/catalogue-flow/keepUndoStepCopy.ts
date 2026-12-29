import { countNoun } from '@/lib/shell/copyFormat';

const named = (titles: readonly string[]) => titles.length > 3
  ? `${titles.slice(0, 2).join(', ')} and ${(titles.length - 2).toString()} more` : titles.length > 1
    ? `${titles.slice(0, -1).join(', ')} and ${titles[titles.length - 1]!}` : titles[0] ?? '';

/** What Undo on the project page says about one Keep. */
export const KEEP_UNDO_COPY = {
  step: 'Keep',
  undone: (count: number) => count === 1 ? 'Keep undone. The photo is as it was before.' : `Keep undone. ${countNoun(count, 'photo')} are as they were before.`,
  undoneFor: (count: number) => count === 0 ? 'Keep was not undone.' : `Keep undone for ${countNoun(count, 'photo')}.`,
  changedSince: (titles: readonly string[]) => `${named(titles)} changed since and ${titles.length === 1 ? 'stays' : 'stay'} kept.`,
  refused: (titles: readonly string[], reason: string) => `${named(titles)}: ${reason}`,
  stopped: (count: number, total: number) => `Stopped. Keep is undone for ${count.toString()} of ${countNoun(total, 'photo')}. Undo again for the rest.`,
  alreadyUndone: 'Nothing to undo: this Keep was undone already.',
  runWorking: 'Nothing undone: the look is still working on this run. Undo again when it is done.',
  noRedo: 'Nothing redone: Undo of a Keep is not redone here. To keep the photos again, open Looks… and then Review Results.',
} as const;
