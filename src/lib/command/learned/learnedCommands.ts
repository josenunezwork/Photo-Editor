import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { commandPhraseRank } from '@/lib/command/commandAliases';
import { guessCommands, readerWords, type CommandGuess, type CommandReader } from './commandReader';

let reader: CommandReader | null = null;
/** Until this is called, and when the file cannot be read, Ask knows only the words of its tables. */
export function setCommandReader(opened: CommandReader | null): void { reader = opened; known = new Map(); }

/** Reads with the tables alone: for words Ask put together itself ("center the text" for "center it"), which nobody typed. */
export function withoutLearnedReader<T>(read: () => T): T {
  const kept = reader;
  reader = null;
  try { return read(); } finally { reader = kept; }
}

/** Set with `scripts/ask-exam` on 2,300 sentences whose right button is known, a wrong one counted twice as much as a right one; an unseen list is the proof. */
export const LIMITS = {
  /**
   * Up to three buttons, when the likeliest jobs together hold this much: the right one is among the first three far more often than
   * it is alone. All the words of a message count. The surest of its clauses is no measure, for it is often sure of the wrong thing.
   */
  row: 0.58,
  /** Up to so many words say all there is, and doubt about them is real: from 0.5 to 0.88 that was wrong more often than right. In a long message it is mostly the story around the wish: right three times in four from there on. */
  fewWords: 7, few: 0.88, manyWords: 18, many: 0.48,
  /** The same for words that tell something ("the ink looks gray"), that ask for the way ("where is the zoom"), that ask or refuse otherwise ("should I crop it"), and where the paid card would open. */
  told: 0.7, way: 0.6, asked: 0.88, noCard: 0.4,
  /** A button stands in the row with this share, and this part of the first one's. */
  inRow: 0.03, near: 0.05,
  /** One job beyond doubt. */
  sure: 0.8,
  /** So sure that the tables' words, which name another command, only sounded alike. */
  overrules: 0.65,
  /** Enough for another job to doubt a phrase that was found by its sound. */
  clearlyOther: 0.5, unlike: 0.25,
  /** So sure of all the words together that they are not cut at their "and": "scale and turn this layer by hand". */
  oneJob: 0.9,
  /** A button found for one piece of a message has at least this in the whole of it. */
  heard: 0.05,
  /** Likely enough to stand beside what the tables found. */
  beside: 0.3,
  /** So likely that it stands beside the tables' button too. */
  second: 0.05,
  /** So surely no wish at all that the tables' words were only mentioned. */
  surelyNone: 0.8,
  /** Two or three together are so sure that a wish which reads like one for a new picture is a job of the app after all ("make it look like a painting"): on held-back sentences right in 184 of 188, and in the way of 3 of 263 wishes for a picture. */
  noPictureRow: 0.9,
  /** A new picture is meant, and no job of the app: at least this for it, and more than for any job. */
  picture: 0.3,
  /** Less than this, and the words were no wish for one. On sentences by people that kept 63 of 274 from the paid card, and at most 2 of them could have meant a picture. */
  hardly: 0.1,
};

/** Undo does not bring back what these take away, so they are offered only when the words name the thing itself: "wipe my history", never "remove the steps". */
export const ONLY_BY_NAME: Readonly<Record<string, RegExp>> = {
  'editor.edit.clear-history': /\bhistory\b/iu,
  'editor.edit.clear-recent-colors': /\bcolou?rs?\b/iu,
  'editor.file.close-document': /\bclos(?:e|ing)\b/iu,
  'editor.select.delete-saved-selection': /\bselections?\b/iu,
  'editor.window.reset-workspace': /\b(?:workspace|layout|panels?|windows?)\b/iu,
};
const mayOffer = (id: string, words: string): boolean => ONLY_BY_NAME[id]?.test(words) ?? true;

/** Tools and presets carry no catalog id of their own; it is their id, spelled the catalog's way. */
export const catalogId = (command: PaletteCommand): string => command.automation?.id ?? `editor.${command.id.replaceAll(':', '.').toLowerCase()}`;
const isNone = (id: string): boolean => id.startsWith('none.');

/** A sentence is read once, though Ask asks about it on every render. */
let known = new Map<string, readonly CommandGuess[]>();
function read(opened: CommandReader, words: string): readonly CommandGuess[] {
  let guesses = known.get(words);
  if (!guesses) { if (known.size > 200) known.clear(); known.set(words, guesses = guessCommands(opened, words)); }
  return guesses;
}

const ASKS_THE_WAY = /\b(?:how (?:(?:do|can|could|would|should) (?:i|we|you)|to)|where(?:'?s| is| are| do| can)|is there (?:a|an|any|some)|show me)\b/iu;
/** What the likeliest jobs have to hold together, by how much was said. */
function rowBar(sentence: string): number {
  if (ASKS_THE_WAY.test(sentence)) return LIMITS.way;
  const said = readerWords(sentence).length;
  return said <= LIMITS.fewWords ? LIMITS.few : said >= LIMITS.manyWords ? LIMITS.many : LIMITS.row;
}
/** The likeliest two or three jobs, when the right one is probably among them: `least` is what they hold together. */
function likelyRow(opened: CommandReader, sentence: string, least: number): readonly CommandGuess[] {
  const jobs = read(opened, sentence).filter(({ id }) => !isNone(id) && mayOffer(id, sentence)).slice(0, 3), [first] = jobs;
  return first && jobs.reduce((sum, { share }) => sum + share, 0) >= least ? jobs.filter(({ share }) => share >= Math.max(LIMITS.inRow, first.share * LIMITS.near)) : [];
}
/** Probably a job of the app, though the words are built like a question, a report or a refusal: "where is the zoom out thing", "the ink looks gray, make it stronger". */
export const isProbablyAJob = (sentence: string): boolean => reader !== null && likelyRow(reader, sentence, ASKS_THE_WAY.test(sentence) ? LIMITS.way : LIMITS.asked).length > 0;

/** Whether these pieces of a message name two different jobs. "The headlights are too blurry, can you sharpen them" has a comma and one wish; where the whole is unclear too, the pieces stand. */
export function areSeveralJobs(sentence: string, pieces: readonly string[]): boolean {
  if (!reader || likelyRow(reader, sentence, rowBar(sentence)).length === 0) return true;
  return new Set(pieces.flatMap(piece => likelyRow(reader!, piece, rowBar(piece))[0]?.id ?? [])).size > 1;
}

/** How surely the whole message means one of the app's own jobs: 0 when it means none, or two of them. */
export function commandCertainty(sentence: string): number {
  const first = reader && read(reader, sentence)[0];
  return first && !isNone(first.id) && mayOffer(first.id, sentence) ? first.share : 0;
}
/** Surely no wish a tool could answer: "delete my account". */
export const surelyNoJob = (sentence: string): boolean => reader !== null && read(reader, sentence).some(({ id, share }) => isNone(id) && id !== 'none.picture' && share >= LIMITS.surelyNone);
/** Whether all the words together leave this command any chance. A scrap of them may sound like anything: "thumb is covering half the frame bro, help" asks for no help page. */
export const isHeardIn = (sentence: string, command: PaletteCommand): boolean => reader === null || read(reader, sentence).some(({ id, share }) => id === catalogId(command) && share >= LIMITS.heard);
/** The job of the app that comes closest, and how sure that is; null without the reader's file. */
export function likeliestCommand(sentence: string): CommandGuess | null {
  return reader && (read(reader, sentence).find(({ id }) => !isNone(id)) ?? null);
}
/** Every job of the app the words could mean, likeliest first, and how likely a new picture is; nothing without the reader's file. */
export function likelyJobs(sentence: string): Readonly<{ jobs: readonly CommandGuess[]; picture: number }> {
  const guesses = reader ? read(reader, sentence) : [];
  return { jobs: guesses.filter(({ id }) => !isNone(id) && mayOffer(id, sentence)), picture: guesses.find(({ id }) => id === 'none.picture')?.share ?? 0 };
}
/** Talk, a question or something no photo editor does, and hardly a new picture: "everything is in a different place" in a complaint about the program. No reason to ask for money. */
export function hardlyANewPicture(sentence: string): boolean {
  const guesses = reader ? read(reader, sentence) : [], [first] = guesses;
  return first !== undefined && isNone(first.id) && first.id !== 'none.picture' && (guesses.find(({ id }) => id === 'none.picture')?.share ?? 0) < LIMITS.hardly;
}
/** One job of the app, whatever joins its words ("mix the red and blue channels"). */
export const meansOneCommand = (sentence: string): boolean => commandCertainty(sentence) >= LIMITS.sure;
/** Beyond doubt a job of the app, or one of two or three near ones, though it may read like a wish for a new picture ("get rid of the fog") or a question ("how do I save it for my sister"). */
export function surelyMeansACommand(sentence: string): boolean {
  if (commandCertainty(sentence) >= LIMITS.sure) return true;
  const near = reader ? read(reader, sentence).slice(0, 3).filter(({ id }) => !isNone(id) && mayOffer(id, sentence)) : [];
  return near.length > 1 && near.reduce((sum, { share }) => sum + share, 0) >= LIMITS.noPictureRow;
}

/**
 * Asked before the paid card opens for words that got no button: the likeliest jobs of the app, however unsure the reader is
 * between them, unless it reads a new picture in the words. Not knowing is no reason to ask for money; free buttons to choose from are the better answer.
 */
export function nearestInsteadOfACard(commands: readonly PaletteCommand[], sentence: string): PaletteCommand[] {
  if (!reader) return [];
  const picture = read(reader, sentence).find(({ id }) => id === 'none.picture')?.share ?? 0, row = likelyRow(reader, sentence, LIMITS.noCard);
  if (!row[0] || picture >= LIMITS.picture && picture > row[0].share) return [];
  return row.flatMap(({ id }) => commands.find(one => catalogId(one) === id) ?? []);
}

/**
 * A second look at what the search for command names found: "put the logo in the middle" holds the words of another command.
 * A command called by its own name, or by a phrase written down for it, stays.
 */
export function settleOffer(commands: readonly PaletteCommand[], sentence: string, offered: PaletteCommand[]): PaletteCommand[] {
  if (!reader || offered.length === 0) return offered;
  const said = sentence.trim().toLowerCase().replace(/[.!?]+$/u, ''), guesses = read(reader, sentence), [first] = guesses;
  // A phrase that only sounds alike ("balck and white" for Auto White Balance) does not count where the reader is sure of another job.
  const isElsewhere = (command: PaletteCommand) => first !== undefined && !isNone(first.id) && first.share >= LIMITS.clearlyOther && (guesses.find(({ id }) => id === catalogId(command))?.share ?? 0) < first.share * LIMITS.unlike;
  return offered.some(command => command.title.toLowerCase() === said || commandPhraseRank(command.title, said) !== null && !isElsewhere(command)) ? offered : offerWithLearned(commands, sentence, offered);
}

/** What the tables found and what the learned reader makes of the sentence, in one answer. `told`: the words are no order. */
export function offerWithLearned(commands: readonly PaletteCommand[], sentence: string, named: PaletteCommand[], told = false): PaletteCommand[] {
  if (!reader) return named;
  const guesses = read(reader, sentence), likeliest = guesses.find(({ id }) => !isNone(id));
  if (likeliest && !mayOffer(likeliest.id, sentence)) return named;
  const buttons = (row: readonly CommandGuess[]) => row.flatMap(({ id, share }) => { const command = commands.find(one => catalogId(one) === id); return command ? [{ command, share }] : []; });
  if (named.length === 0) return buttons(likelyRow(reader, sentence, told ? Math.max(rowBar(sentence), LIMITS.told) : rowBar(sentence))).map(({ command }) => command);
  const [first, second] = buttons(guesses.filter(({ id }) => !isNone(id) && mayOffer(id, sentence)).slice(0, 3));
  if (!first) return named;
  if (guesses.reduce((sum, { id, share }) => isNone(id) ? sum + share : sum, 0) > LIMITS.surelyNone) return [];
  if (named.length === 1 && named[0] === first.command && second && second.share >= LIMITS.second) return [first.command, second.command];
  // Among commands the tables found, theirs is the usual order (Flip Horizontal before Flip Vertical), unless one of them is clearly meant.
  if (named.includes(first.command)) return first.share >= LIMITS.clearlyOther ? [first.command, ...named.filter(command => command !== first.command)] : named;
  if (first.share < LIMITS.beside) return named;
  if (first.share >= LIMITS.overrules) return [first.command];
  const ofNamed = guesses.find(({ id }) => id === catalogId(named[0]!))?.share ?? 0;
  return ofNamed < first.share * LIMITS.unlike ? [first.command, named[0]!] : [named[0]!, first.command];
}
