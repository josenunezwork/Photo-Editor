/** What a program saved to look at for itself, or beside the very layers it handed back, is no file the person asked for: it goes no further than the app. */
import type { ProgramBoxOutcome, ProgramBoxResult } from './programBox';

/** The person speaks of files: then every one of them may be wanted. */
const WANTS_FILES = /\b(?:png|jpe?g|webp|tiff?|ps[db]|pdf|files?|export\w*|sav(?:e|es|ed|ing)|cop(?:y|ies)|downloads?|previews?|versions?|separate(?:ly)?|dateien|datei|speicher\w*|kopien?|exportier\w*|vorschau|archivos?|guarda\w*|copias?|exporta\w*|descarga\w*|fichiers?|enregistre\w*|copies?|exporte\w*|télécharge\w*)\b/iu;
/** What programs call a picture that is only looked at, and nothing else in its name. */
const LOOKS_ONLY = /^(?:preview|check|test|debug|te?mp)[-_ ]?\d*$/iu;
const last = (name: string): string => name.split('/').at(-1)!, looksOnly = (name: string): boolean => LOOKS_ONLY.test(last(name).replace(/\.[^.]*$/u, ''));

/** `wished`: all that the person said; `given`: the names of their photos. The same outcome where there is no such file, where they asked for files, or where the answer tells them of it by its name. */
export function withoutHelpers(outcome: ProgramBoxOutcome, wished: string, given: readonly string[]): ProgramBoxOutcome {
  const { answer, results } = outcome;
  // Without an answer the program only looked, and its writer needs to see what it saved.
  if (answer?.did !== 'done' || WANTS_FILES.test(wished)) return outcome;
  const handedBack = results.flatMap(one => (one.kind === 'layer' && one.ofOpen !== undefined ? [one.ofOpen] : []));
  // One drawing that is not what the layers make: they were drawn to be seen side by side.
  const areCopies = results.every(one => one.kind !== 'picture' || one.ofOpen === undefined || handedBack.includes(one.ofOpen)), isNamedSo = !given.some(looksOnly);
  const isHelper = (one: ProgramBoxResult): boolean => one.kind === 'picture' && !answer.say.includes(last(one.name)) && ((areCopies && one.ofOpen !== undefined) || (isNamedSo && looksOnly(one.name)));
  const left = results.filter(one => !isHelper(one));
  return left.length === results.length || !left.some(({ kind }) => kind !== 'file') ? outcome : { ...outcome, results: left };
}
