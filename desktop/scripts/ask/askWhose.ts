/** Whose a sentence is: what the kit or a check says of one photo belongs to that photo alone. */
export interface Whose { readonly of: (photo: string) => string[]; /** What names none of them, as one text: nobody knows whose it is. */ readonly unnamed: string }

const literal = (name: string): string => name.replaceAll(/[\\^$.*+?()[\]{}|]/gu, '\\$&');

/** `sources`: each name that a sentence can hold, of a photo or of what came out, and the one photo that it means; null where that is not known. The longer name counts, so 1.jpg is not meant by 11.jpg. */
export function whoseIs(sentences: readonly string[], sources: ReadonlyMap<string, string | null>, count: number, asTold: (sentence: string) => string = (sentence) => sentence): Whose {
  const all = [...new Set(sentences)], told = (some: readonly string[]): string[] => [...new Set(some.map(asTold))];
  if (count === 1) return { of: () => told(all), unnamed: '' };
  const anyName = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${[...sources.keys()].sort((a, b) => b.length - a.length).map(literal).join('|')})`, 'gu'), named = new Map(all.map((one) => [one, (one.match(anyName) ?? []).map((name) => sources.get(name) ?? null)]));
  const isUnnamed = (one: string): boolean => { const its = named.get(one)!; return !its.length || its.includes(null); };
  return { of: (photo) => told(all.filter((one) => !isUnnamed(one) && named.get(one)!.includes(photo))), unnamed: told(all.filter(isUnnamed)).join(' ') };
}

/** Lays one picture into another, so what is said of one photo may be about the picture of another one. */
const JOINS = /\b(?:newFile|together|printOn)\s*\(|\.\s*add\s*\(/u;
/** The `sources` of what a program of several photos made. `isKnown`: a photo that has a picture of its own, or of which it is said why not. */
export function sourcesIn(program: string, results: readonly { readonly name: string }[], from: (result: string) => string | null, photos: readonly string[], isKnown: (photo: string) => boolean): Map<string, string | null> {
  const isJoined = JOINS.test(program);
  return new Map([...results.map(({ name }) => [name, isJoined ? null : from(name)] as const), ...photos.map((name) => [name, !isJoined && isKnown(name) ? name : null] as const)]);
}
