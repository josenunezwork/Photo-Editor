/** Whose a sentence is: what the kit or a check says of one photo belongs to that photo alone, and what names none belongs to all of them together. */
export interface Whose { readonly of: (photo: string) => string[]; /** What names none of them. */ readonly ofSet: readonly string[] }

const literal = (name: string): string => name.replaceAll(/[\\^$.*+?()[\]{}|]/gu, '\\$&');

/** `made`: what came out, and the photo that it was made of; null for a picture of several. The longer name counts, so 1.jpg is not meant by 11.jpg. */
export function whoseIs(sentences: readonly string[], photos: readonly string[], made: ReadonlyMap<string, string | null>, asTold: (sentence: string) => string = (sentence) => sentence): Whose {
  const all = [...new Set(sentences)];
  if (photos.length === 1) return { of: () => all.map(asTold), ofSet: [] };
  const sources = new Map([...made, ...photos.map((name) => [name, name] as const)]), names = [...sources.keys()].sort((a, b) => b.length - a.length);
  const anyName = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${names.map(literal).join('|')})`, 'gu'), named = new Map(all.map((one) => [one, new Set((one.match(anyName) ?? []).flatMap((name) => sources.get(name) ?? []))]));
  return { of: (photo) => all.filter((one) => named.get(one)!.has(photo)).map(asTold), ofSet: all.filter((one) => !named.get(one)!.size).map(asTold) };
}
