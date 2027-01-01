/** Photos of which nothing was made, though the wish is about all of them and each picture that came is one photo by itself. */
import { isPicture, sourcesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

export const ALL = /\b(?:all|each|every|both|alle|jede[mnrs]?|beide[nr]?|tod[oa]s|cada|amb[oa]s)\b/iu;
/** Several in one picture, or a question about them. */
const TOGETHER = /\b(?:one|single|same) (?:picture|image|photo|sheet|page|file)\b|\b(?:together|next to|side by side|beside|collage|grid|row|line|which|what)\b|\b(?:ein(?:em)? bild|zusammen|nebeneinander|welche[rs]?|junt[oa]s|una (?:foto|imagen)|cu[aá]l)\b/iu;
const stem = (name: string): string => name.split('/').at(-1)!.replace(/\.[^.]*$/u, '');

const STAYS = /\b(?:already|unchanged|untouched|unaltered|left|leave|stays?|stayed|kept|remains?|(?:not|n['’]t) (?:be )?(?:changed?|need)|as (?:it|they|you) (?:was|were|is|are|gave|sent)|bereits|schon|unverändert|gelassen|bleib\w*|blieb\w*|geblieben|igual|sin cambi\w+|déjà|inchang\w+)\b|(?<!\p{L})ya(?!\p{L})/iu;
const partsOf = (name: string): string[] => stem(name).toLowerCase().split(/[^\p{L}\d]+/u).filter((part) => part.length > 1);
/** Whether a sentence for the person says of this one photo that it stays as it was: by its file, or by a word of it that no other file has. */
export function saysItStays(say: string, name: string, files: readonly string[]): boolean {
  const others = new Set(files.filter((one) => one !== name).flatMap(partsOf)), own = new Set(partsOf(name).filter((part) => !others.has(part))), file = name.split('/').at(-1)!.toLowerCase();
  return say.split(/(?<=[.!?;])\s+/u).some((sentence) => STAYS.test(sentence) && (sentence.toLowerCase().includes(file) || sentence.toLowerCase().split(/[^\p{L}\d]+/u).some((word) => own.has(word))));
}

/** `sizeOf` a given photo: a picture as large as its photo is that photo, and no sheet of several under the name of the first. */
export function fewerThanAsked(wish: string, files: readonly string[], sizeOf: (name: string) => { readonly width: number; readonly height: number } | null, { answer, results }: ProgramBoxOutcome): string[] {
  const photos = files.filter(isPicture), pictures = results.flatMap((one) => (one.kind === 'picture' ? [one] : []));
  if (photos.length < 2 || !pictures.length || pictures.length >= photos.length || answer?.did !== 'done' || !ALL.test(wish) || TOGETHER.test(wish)) return [];
  const from = sourcesOf(pictures, photos), made = new Set<string>();
  for (const { height, name, width } of pictures) { const source = from(name), size = source === null ? null : sizeOf(source); if (source === null || size?.width !== width || size.height !== height) return []; made.add(source); }
  return photos.filter((name) => !made.has(name) && !answer.say.includes(stem(name)) && !saysItStays(answer.say, name, photos));
}
/** For work that broke off: the photos that have no picture of their own yet. Empty where a picture is not one photo by itself, for then nobody can tell. */
export function notMadeYet(wish: string, files: readonly string[], { results }: Pick<ProgramBoxOutcome, 'results'>): string[] {
  const photos = files.filter(isPicture), pictures = results.flatMap((one) => (one.kind === 'picture' ? [one] : []));
  if (photos.length < 2 || !pictures.length || pictures.length >= photos.length || TOGETHER.test(wish)) return [];
  const from = sourcesOf(pictures, photos), made = pictures.map(({ name }) => from(name));
  return made.includes(null) ? [] : photos.filter((name) => !made.includes(name));
}
