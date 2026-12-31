/** What the kit and the app's tools advise names `imagine` in many places. Where there is no image model that way costs its writer a turn, so it is taken out of what they are told. */
const INSTEAD = 'There is no image model here: lay a piece of the ground from beside it over that place, give the thing a ground of its own, or say what cannot be done.';
const ADVICE: readonly (readonly [says: RegExp, now: string])[] = [
  [/`imagine` is the way here(?:, about 6 cents)?\./gu, INSTEAD], [/`imagine` fills it anew; or make it larger/gu, 'Make it larger'], [/ `imagine` fills that place anew\./gu, ` ${INSTEAD}`],
  [/Else `imagine`, or a ground/gu, 'Else a ground'], [/\. Else `imagine`/gu, ''], [/ `imagine` costs money and is only for what must be drawn, never for a color, a plain ground or an edge\./gu, ''],
  [/, and `imagine` takes one away/gu, ''], [/Next: `imagine` with `at` around that place, about 6 cents, or say/gu, 'Say'], [/Have the rest drawn first with `imagine`, or leave/gu, 'Leave'], [/, or have the missing rest drawn first with `imagine`/gu, ''],
  [/Take the words off with imagine first, or make/gu, 'Make'], [/, or take the lettering off with imagine first/gu, ''],
];
export const withoutPainter = (words: string): string => ADVICE.reduce((said, [says, now]) => said.replace(says, now), words);
