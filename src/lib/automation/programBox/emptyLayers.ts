/** A layer that came out empty is not there for the person, whatever the answer says of it. */
import { ProgramBoxError, type ProgramBoxOutcome } from './programBox';

const SMALL = new Set('the and for with from under over into onto behind beneath below above around its this that der die das den dem des ein eine und für mit von vor aus auf unter über hinter les des une pour avec sous sur dans los las una con por para del bajo sobre'.split(' '));
const wordsOf = (text: string): string[] => text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
/** All of its own words stand there: “light sand” does not speak of “Warm light”. */
const speaksOf = (text: string, name: string): boolean => { const there = new Set(wordsOf(text)), own = wordsOf(name).filter(word => !SMALL.has(word)); return own.length > 0 && own.every(word => there.has(word)); };

/** `mayMend`: its writer can still write again, and did not hear of it yet. `standsIn`: it was handed a stand-in for a picture that is not drawn yet, so what is empty now may not be so in the end. Throws when the wish or the answer names an empty layer, or nothing else was made; else the answer says that it is not there. */
export function withoutEmpty(outcome: ProgramBoxOutcome, wished: string, mayMend: boolean, standsIn = false): ProgramBoxOutcome {
  const { answer, printed, results } = outcome;
  if (answer?.did !== 'done' || !answer.missing?.length) return outcome;
  const { missing } = answer, isAll = results.length > 0 && results.every(one => one.kind === 'layer' && missing.includes(one.name));
  const named = isAll ? missing : missing.filter(name => speaksOf(wished, name) || speaksOf(answer.say, name)), quoted = (names: readonly string[]): string => names.map(name => `“${name}”`).join(', ');
  if (!standsIn && (isAll || (mayMend && named.length))) throw new ProgramBoxError('program', `The layer ${quoted(named)} is empty: every pixel of it is clear. Paint it, like change(fill(width, height, 'transparent'), (r, g, b, a, x, y) => [60, 45, 30, 90]), or leave it out and do not speak of it. Did the person ask for an empty layer: doc.add(picture, { name, empty: true }).`, null, printed);
  return { ...outcome, answer: { ...answer, say: `${answer.say} Nothing was painted for ${quoted(missing)}, so it is not in the picture.` } };
}
