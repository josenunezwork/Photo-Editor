import type { PaletteCommand } from '../commandPaletteCore';
import { guessCommands, type CommandGuess, type CommandReader } from './commandReader';

let reader: CommandReader | null = null;
/** Until this is called, and when the file cannot be read, Ask knows only the words of its tables. */
export function useCommandReader(opened: CommandReader | null): void { reader = opened; known = new Map(); }

export const LIMITS = {
  /** One button: this share of the certainty, and this lead before the second. */
  sure: 0.45, lead: 0.2,
  /** Two or three buttons, when together they hold this much and each at least the second number. */
  together: 0.6, each: 0.12,
  /** More than this for "no command", and Ask stays quiet. */
  quiet: 0.35,
  /** So sure that the tables' words, which name another command, only sounded alike. */
  overrules: 0.5,
  /** A clause that speaks for the whole sentence. */
  clause: 0.5,
  /** Likely enough to stand beside what the tables found. */
  beside: 0.25,
  /** So surely no wish at all that the tables' words were only mentioned. */
  surelyNone: 0.8,
  /** So sure that a wish which reads like one for a new picture is a job of the app after all. */
  noPicture: 0.6,
};

/** Tools and presets carry no catalog id of their own; it is their id, spelled the catalog's way. */
const catalogId = (command: PaletteCommand): string => command.automation?.id ?? `editor.${command.id.replaceAll(':', '.').toLowerCase()}`;
const isNone = (id: string): boolean => id.startsWith('none.');

/** A sentence is read once, though Ask asks about it on every render. */
let known = new Map<string, readonly CommandGuess[]>();

/**
 * The clearest reading: of all the words, or of one clause, since a greeting, a reason or a thank-you around the wish says
 * nothing about it. Null when two clauses clearly name two jobs; those are read one by one.
 */
function clearestReading(opened: CommandReader, sentence: string): readonly CommandGuess[] | null {
  const read = (words: string): readonly CommandGuess[] => {
    let guesses = known.get(words);
    if (!guesses) { if (known.size > 200) known.clear(); known.set(words, guesses = guessCommands(opened, words)); }
    return guesses;
  };
  const whole = read(sentence);
  const clauses = sentence.split(/[.!?;,]+\s+|\s+(?:because|since|but|so (?:that|i|it|we|they))\s+/iu).filter(clause => clause.trim().split(/\s+/u).length > 1).map(read);
  if (clauses.length < 2) return whole;
  const clear = clauses.filter(([first]) => first && !isNone(first.id) && first.share >= LIMITS.clause);
  if (new Set(clear.map(([first]) => first!.id)).size > 1) return null;
  if (clauses.some(([first]) => first?.id === 'none.picture' && first.share >= LIMITS.clause)) return whole;
  return clear.reduce((best, guesses) => isNone(best[0]?.id ?? 'none.') || guesses[0]!.share > best[0]!.share ? guesses : best, whole);
}

/** How surely the whole message means one of the app's own jobs: 0 when it means none, or two of them. */
export function commandCertainty(sentence: string): number {
  const first = reader && clearestReading(reader, sentence)?.[0];
  return first && !isNone(first.id) ? first.share : 0;
}
/** One job of the app, whatever joins its words ("mix the red and blue channels"). */
export const meansOneCommand = (sentence: string): boolean => commandCertainty(sentence) >= LIMITS.sure;
/** Beyond doubt a job of the app, though it may read like a wish for a new picture ("get rid of the fog"). */
export const surelyMeansACommand = (sentence: string): boolean => commandCertainty(sentence) >= LIMITS.noPicture;

/**
 * A second look at what the search for command names found: "put the logo in the middle" holds the words of another command.
 * A command called by its own name stays.
 */
export function settleOffer(commands: readonly PaletteCommand[], sentence: string, offered: PaletteCommand[]): PaletteCommand[] {
  const said = sentence.trim().toLowerCase().replace(/[.!?]+$/u, '');
  return !reader || offered.length === 0 || offered.some(command => command.title.toLowerCase() === said) ? offered : offerWithLearned(commands, sentence, sentence, offered);
}

/** What the tables found and what the learned reader makes of the sentence, in one answer. `plain`: the same words without greeting and reason. */
export function offerWithLearned(commands: readonly PaletteCommand[], sentence: string, plain: string, named: PaletteCommand[]): PaletteCommand[] {
  if (!reader) return named;
  const [whole, bare] = [sentence, plain].map(words => clearestReading(reader!, words) ?? []);
  const guesses = (bare![0]?.share ?? 0) > (whole![0]?.share ?? 0) ? bare! : whole!;
  const none = guesses.reduce((sum, { id, share }) => isNone(id) ? sum + share : sum, 0);
  const meant = guesses.filter(({ id }) => !isNone(id)).slice(0, 3).flatMap(({ id, share }) => {
    const command = commands.find(one => catalogId(one) === id);
    return command ? [{ command, share }] : [];
  });
  const [first, second] = meant;
  if (!first) return named;
  if (named.length > 0) {
    if (named.includes(first.command)) return [first.command, ...named.filter(command => command !== first.command)];
    if (none > LIMITS.surelyNone) return [];
    return first.share >= LIMITS.overrules ? [first.command] : first.share >= LIMITS.beside ? [named[0]!, first.command] : named;
  }
  if (none > LIMITS.quiet) return [];
  if (first.share >= LIMITS.sure && first.share - (second?.share ?? 0) >= LIMITS.lead) return [first.command];
  const likely = meant.filter(({ share }) => share >= LIMITS.each);
  return likely.length > 1 && likely.reduce((sum, { share }) => sum + share, 0) >= LIMITS.together ? likely.map(({ command }) => command) : [];
}
