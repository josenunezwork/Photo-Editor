/** A layer that came out empty is not there for the person, whatever the answer says of it. */
import { ProgramBoxError, type ProgramBoxOutcome } from './programBox';

const COPY = { missing: (names: readonly string[]) => `Nothing was painted for ${names.map(name => `“${name}”`).join(', ')}, so it is not in the picture.` };
const wordsOf = (text: string): string[] => text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];

/** `mayMend`: its writer did not hear of it yet, and `onRefused` notes that they do now. Throws for them when the answer speaks of an empty layer; else the layer is left out, and the answer says so in place of what it claimed. */
export function withoutEmpty(outcome: ProgramBoxOutcome, mayMend: boolean, onRefused: () => void = () => undefined): ProgramBoxOutcome {
  const { answer, printed, results } = outcome;
  if (answer?.did !== 'done' || !answer.missing?.length) return outcome;
  // “Mug shadow”: the mug is there.
  const there = new Set(results.flatMap(one => (one.kind === 'layer' ? wordsOf(one.name) : []))), missing = answer.missing, its = new Set(missing.flatMap(name => { const all = wordsOf(name), own = all.filter(word => !there.has(word)); return own.length ? own : all; }));
  const claims = (text: string): boolean => wordsOf(text).some(word => its.has(word));
  if (mayMend && claims(answer.say)) { onRefused(); throw new ProgramBoxError('program', `The answer speaks of ${missing.map(name => `“${name}”`).join(', ')}, but that layer is empty: every pixel of it is clear. Paint it, like change(fill(width, height, 'transparent'), (r, g, b, a, x, y) => [60, 45, 30, 90]), or leave it out and do not speak of it.`, null, printed); }
  const stands = answer.say.split(/(?<=[.!?])\s+/u).filter(sentence => !claims(sentence));
  return { ...outcome, answer: { ...answer, say: [...stands, COPY.missing(missing)].join(' ') } };
}
