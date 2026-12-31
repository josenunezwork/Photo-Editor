/**
 * Where the work at the desk stands when whoever leads is stuck (trail.ts), for somebody larger who has read nothing of it: what stood there
 * at the beginning, the state that stands under its name with its doubtful places enlarged, one line for each try and why it did not hold,
 * and what lies ready. The larger one either says the way (advice.ts) or goes on from there itself; then this takes the place of the
 * conversation, which is long, costs more and is full of the other one's thoughts.
 */
import { pairOf } from '@/lib/automation/askLook/pairs';
import type { Doubt } from '@/lib/automation/askLook/look';

import type { CountedAs } from '@/lib/automation/programBox/seenUnit';

import type { Shown } from './desk';
import { toldDoubt } from './placeTold';
import type { Said } from './talk';
import type { Sign } from './trail';

export interface Standing {
  readonly sign: Sign | 'asked' | 'late';
  readonly question?: string;
  /** What stood in front of whoever leads at the beginning: photo, finds, wish. */
  readonly first: readonly Said[];
  /** The state that stands, whole, and what is said against it; null when there is none. `isTried`: nobody handed it in or looked at it. */
  readonly state: { readonly name: string; readonly shown: Shown; readonly doubts: readonly Doubt[]; readonly isTried?: true } | null;
  /** What a place counts, for whoever reads this. */
  readonly counted?: CountedAs;
  readonly tried: string;
  readonly kept: string;
}
export const WHY: Readonly<Record<Standing['sign'], string>> = {
  again: 'Two looks found a fault at the same place.', 'gave up': 'They wanted to give up.', 'same way': 'The same way failed twice.', worse: 'Their last mend made it worse, so the state before it stands.', asked: 'They ask you themselves.', late: 'What they handed in came back, and time is short.',
};
const MOST_PLACES = 3, words = (text: string): Said => ({ is: 'words', text });

/** Pictures and words up to here; what is wanted now comes behind them. */
export function standingSaid({ counted = 'own', first, kept, state, tried }: Standing): readonly Said[] {
  const places = (state?.doubts ?? []).filter(({ place }) => place !== null).slice(0, MOST_PLACES), whole = (state?.doubts ?? []).filter(({ place }) => place === null);
  return [
    ...first,
    ...(state ? [words(`${state.isTried ? 'Their last state, which nobody has looked at' : 'The state that stands'}, kept as \`${state.name}\`: ${state.shown.shows}`), { is: 'picture', pixels: state.shown.pixels } as const, ...(whole.length ? [words(`Said against all of it: ${whole.map(({ why }) => why).join(' | ')}`)] : []),
      ...places.flatMap(({ place, why }): Said[] => [words(`A doubtful place, ${toldDoubt({ place }, counted)}, first as it was, then as it is. Said of it: ${why}`), { is: 'picture', pixels: pairOf(place!) }])] : [words('Nothing stands yet that could be handed over.')]),
    words(`What was tried, in turn:\n${tried || 'nothing'}\n\nKept on the desk: ${kept}.`),
  ];
}

/** For whoever goes on in the place of the one that is stuck. */
export const takenOver = (standing: Standing): readonly Said[] => {
  const { sign, state } = standing, name = state ? `\`${state.name}\`` : '';
  return [...standingSaid(standing), words([
    `Somebody quicker than you did this at your desk and is stuck. ${WHY[sign]} You go on in their place, with the same tools; all that is kept lies there for \`await kept('…')\`.`,
    state ? `Look at the pictures first: what is said against ${name} may be wrong, and what is worst may not have been said. Where only places in it are wrong, begin from ${name} and mend those. Where its way is wrong, a bad cut-out or the wrong part, begin from the photo, and use of theirs only what is right.` : 'Look at the photo first: perhaps they took the wrong thing or the wrong command.',
    `Do not repeat a way that failed, unless you change what made it fail.${state && !state.isTried ? ` If ${name} is right at 100 % as it is, call finish with it.` : ''}`,
  ].join('\n'))];
};
