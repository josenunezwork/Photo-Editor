import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { commandPhraseRank } from '@/lib/command/commandAliases';
import { guessCommands, type CommandGuess, type CommandReader } from './commandReader';

let reader: CommandReader | null = null;
/** Until this is called, and when the file cannot be read, Ask knows only the words of its tables. */
export function setCommandReader(opened: CommandReader | null): void { reader = opened; known = new Map(); }

/** Reads with the tables alone: for words Ask put together itself ("center the text" for "center it"), which nobody typed. */
export function withoutLearnedReader<T>(read: () => T): T {
  const kept = reader;
  reader = null;
  try { return read(); } finally { reader = kept; }
}

/** Set on sentences held back in five turns (`scripts/command-reader/train.ts --check 0` to `4`), so that few offers are wrong; the unseen list of `scripts/ask-exam` is the proof. */
export const LIMITS = {
  /** One button: this share of the certainty, and this lead before the second. */
  sure: 0.8, lead: 0.3,
  /** Two or three buttons, when together they hold this much and each at least the second number. */
  together: 0.7, each: 0.05,
  /** Beside the first button only what is nearly as sure: this part of its share. */
  near: 0.12,
  /** More than this for "no command", and Ask stays quiet. */
  quiet: 0.15,
  /** So sure that the tables' words, which name another command, only sounded alike. */
  overrules: 0.65,
  /** Enough for another job to doubt a phrase that was found by its sound. */
  clearlyOther: 0.5, unlike: 0.25,
  /** So sure of all the words together that they are not cut at their "and": "scale and turn this layer by hand". */
  oneJob: 0.9,
  /** A clause that speaks for the whole sentence. */
  clause: 0.6,
  /** Two clauses name two jobs, and the whole sentence is this sure of one of them. */
  oneOfThem: 0.75,
  /** A button found for one piece of a message has at least this in the whole of it. */
  heard: 0.02,
  /** Likely enough to stand beside what the tables found. */
  beside: 0.3,
  /** So surely no wish at all that the tables' words were only mentioned. */
  surelyNone: 0.8,
  /** The same for words that tell or ask something: "the edges look jagged", but not "where are my photos saved". */
  told: 0.65,
  /** For words that rather say what should stay: "keep it like this", but also "keep this selection for later". */
  kept: 0.9,
  /** So sure that a wish which reads like one for a new picture is a job of the app after all. */
  noPicture: 0.8,
  /** The same for a row of two or three together ("make it look like a painting"): on held-back sentences right in 184 of 188, and in the way of 3 of 263 wishes for a picture. */
  noPictureRow: 0.9,
  /** A new picture is meant, and no job of the app: at least this for it, and more than for any job. */
  picture: 0.3,
  /** Less than this, and the words were no wish for one. On sentences by people that kept 63 of 274 from the paid card, and at most 2 of them could have meant a picture. */
  hardly: 0.1,
  /** Without that the likeliest jobs stand where the paid card would open, when the first is at least so likely and each other one this part of it. */
  noCardFirst: 0.35, noCardNear: 0.12,
  /** Not more than this for all that is no job. Where next to nothing speaks against a job, and always for one part of a message, the second pair counts. */
  noCard: 0.3, clearFirst: 0.3, clearNone: 0.1,
  /** So likely that it stands beside a button that is sure enough: two to choose from are better than one that may be wrong. */
  second: 0.05,
  /** Two or three buttons: together at least this. The surest single clause is no measure; it is often sure of the wrong thing. */
  row: 0.5,
  /** The same for words that ask or tell something, for one part of a message, and where the paid card would open. */
  rowAsked: 0.6, rowTold: 0.5, rowPart: 0.6, rowCard: 0.6,
  /** A button stands in the row with this share, and this part of the first one's. */
  inRow: 0.03, nearFirst: 0.05,
  /** 1: clauses may speak for the whole */ byClause: 0,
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
const catalogId = (command: PaletteCommand): string => command.automation?.id ?? `editor.${command.id.replaceAll(':', '.').toLowerCase()}`;
/** The menu a command stands in, or `tool`, `preset`: how sure the reader has to be differs between them. */
const kindOf = (id: string): string => id.split('.')[1] ?? '';
/** Fitted with `scripts/ask-exam` on the half of the sentences that is open for work: a right button counts one, a wrong one minus two. */
export const SURE_OF: Record<string, number> = { tool: 0.65, 'tool-options': 0.65, filter: 0.65, file: 0.65 };
const isNone = (id: string): boolean => id.startsWith('none.');

/** A sentence is read once, though Ask asks about it on every render. */
let known = new Map<string, readonly CommandGuess[]>();
function read(opened: CommandReader, words: string): readonly CommandGuess[] {
  let guesses = known.get(words);
  if (!guesses) { if (known.size > 200) known.clear(); known.set(words, guesses = guessCommands(opened, words)); }
  return guesses;
}

/** Where one clause of a message ends and the next begins: "I'd be glad if you could | flip it | so she looks to the left". */
const CLAUSE_ENDS = /[.!?;,]+\s+|\s+(?:because|since|but|so (?:that|i|it|we|they|he|she))\s+|\b(?:(?:if|whether|that) (?:you|we)(?:'d| could| can| would| will)?|(?:ask|like|love|want|need) you to|(?:possible|okay|ok|nice|great|able|like|love|want|need|trying|how) to|would you mind|(?:can|could|would|will) you)\s+/iu;
/** It gives the reason or tells the story; an order beside it is the wish. */
const TELLS_WHY = /^(?!(?:i|we)(?:'d| would)? (?:want|need|like|love|wish)\b)(?:i|it|it's|they|he|she|we|this|that|there|my|our|she's|he's|i'm|i've)\b/iu;

/**
 * The clearest reading: of all the words, or of one clause, since a greeting, a reason or a thank-you around the wish says
 * nothing about it. Empty when two clauses clearly name two jobs; those are read one by one.
 */
function clearestReading(opened: CommandReader, sentence: string): readonly CommandGuess[] {
  const whole = read(opened, sentence);
  if (!LIMITS.byClause) return whole;
  const clauses = sentence.split(CLAUSE_ENDS).filter(clause => clause.trim().split(/\s+/u).length > 1 && clause !== sentence).map(words => ({ words, guesses: read(opened, words) }));
  if (clauses.some(({ guesses: [first] }) => first?.id === 'none.picture' && first.share >= LIMITS.clause)) return whole;
  const clear = clauses.filter(({ guesses: [first] }) => first && !isNone(first.id) && first.share >= LIMITS.clause);
  const orders = clear.filter(({ words }) => !TELLS_WHY.test(words));
  const wishes = orders.length > 0 ? orders : clear;
  if (new Set(wishes.map(({ guesses }) => guesses[0]!.id)).size > 1) {
    // "The head is too small, the form says 35 mm": the clauses sound like two jobs, but all the words together name one of them.
    const [first] = whole;
    return first && !isNone(first.id) && first.share >= LIMITS.oneOfThem && wishes.some(({ guesses }) => guesses[0]!.id === first.id) ? whole : [];
  }
  return wishes.reduce((best, { guesses }) => isNone(best[0]?.id ?? 'none.') || guesses[0]!.share > best[0]!.share ? guesses : best, whole);
}

/** The likeliest two or three jobs, when the right one is probably among them: `least` is what they hold together. */
function likelyRow(opened: CommandReader, sentence: string, least: number): readonly CommandGuess[] {
  const jobs = read(opened, sentence).filter(({ id }) => !isNone(id) && mayOffer(id, sentence)).slice(0, 3), [first] = jobs;
  return first && jobs.reduce((sum, { share }) => sum + share, 0) >= least ? jobs.filter(({ share }) => share >= Math.max(LIMITS.inRow, first.share * LIMITS.nearFirst)) : [];
}
/** Probably a job of the app, though the words are built like a question, a report or a refusal: "where is the zoom out thing", "the ink looks gray, make it stronger". */
export const isProbablyAJob = (sentence: string): boolean => reader !== null && likelyRow(reader, sentence, LIMITS.rowAsked).length > 0;

/** How surely the whole message means one of the app's own jobs: 0 when it means none, or two of them. */
export function commandCertainty(sentence: string): number {
  const first = reader && clearestReading(reader, sentence)[0];
  return first && !isNone(first.id) && mayOffer(first.id, sentence) ? first.share : 0;
}
/** Surely no wish a tool could answer: "delete my account". */
export const surelyNoJob = (sentence: string): boolean => reader !== null && read(reader, sentence).some(({ id, share }) => isNone(id) && id !== 'none.picture' && share >= LIMITS.surelyNone);
/** Whether all the words together leave this command any chance. A scrap of them may sound like anything: "thumb is covering half the frame bro, help" asks for no help page. */
export const isHeardIn = (sentence: string, command: PaletteCommand): boolean => reader === null || read(reader, sentence).some(({ id, share }) => id === catalogId(command) && share >= LIMITS.heard);
/** The job of the app that comes closest, and how sure that is; null without the reader's file. */
export function likeliestCommand(sentence: string): CommandGuess | null {
  return reader && (clearestReading(reader, sentence).find(({ id }) => !isNone(id)) ?? null);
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
  if (commandCertainty(sentence) >= LIMITS.noPicture) return true;
  const near = reader ? clearestReading(reader, sentence).slice(0, 3).filter(({ id }) => !isNone(id) && mayOffer(id, sentence)) : [];
  return near.length > 1 && near.reduce((sum, { share }) => sum + share, 0) >= LIMITS.noPictureRow;
}

/**
 * Asked before the paid card opens for words that got no button: the likeliest jobs of the app, however unsure the reader is
 * between them, unless it reads a new picture in the words. Not knowing is no reason to ask for money; free buttons to choose from are the better answer.
 */
export function nearestInsteadOfACard(commands: readonly PaletteCommand[], sentence: string, isPart = false): PaletteCommand[] {
  if (!reader) return [];
  const picture = read(reader, sentence).find(({ id }) => id === 'none.picture')?.share ?? 0, row = likelyRow(reader, sentence, isPart ? LIMITS.rowPart : LIMITS.rowCard);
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
  return offered.some(command => command.title.toLowerCase() === said || commandPhraseRank(command.title, said) !== null && !isElsewhere(command)) ? offered : offerWithLearned(commands, sentence, sentence, offered);
}

/** What the tables found and what the learned reader makes of the sentence, in one answer. `plain`: the same words without greeting and reason. `told`: they are no order. */
export function offerWithLearned(commands: readonly PaletteCommand[], sentence: string, plain: string, named: PaletteCommand[], told = false): PaletteCommand[] {
  if (!reader) return named;
  const [whole, bare] = [sentence, plain].map(words => clearestReading(reader!, words));
  // Either is empty when its clauses name two jobs, and then says nothing.
  const guesses = whole![0] && bare![0] && bare![0].share > whole![0].share ? bare! : whole!;
  const none = guesses.reduce((sum, { id, share }) => isNone(id) ? sum + share : sum, 0);
  const wished = guesses.filter(({ id }) => !isNone(id));
  if (wished[0] && !mayOffer(wished[0].id, sentence)) return named;
  const meant = wished.filter(({ id }) => mayOffer(id, sentence)).slice(0, 3).flatMap(({ id, share }) => {
    const command = commands.find(one => catalogId(one) === id);
    return command ? [{ command, share, sure: SURE_OF[kindOf(id)] ?? LIMITS.sure }] : [];
  });
  const [first, second] = meant;
  if (!first) return named;
  if (named.length > 0) {
    if (none > LIMITS.surelyNone) return [];
    // Among commands the tables found, theirs is the usual order: Flip Horizontal before Flip Vertical.
    if (named.length === 1 && named[0] === first.command && second && second.share >= LIMITS.second) return [first.command, second.command];
    if (named.includes(first.command) || first.share < LIMITS.beside) return named;
    return first.share >= LIMITS.overrules ? [first.command] : [named[0]!, first.command];
  }
  const together = meant.reduce((sum, { share }) => sum + share, 0);
  if (together < (told ? LIMITS.rowTold : LIMITS.row)) return [];
  const isSure = first.share >= first.sure;
  if (isSure && first.share - (second?.share ?? 0) >= LIMITS.lead) return second && second.share >= LIMITS.second ? [first.command, second.command] : [first.command];
  return meant.filter(({ share }) => share >= Math.max(LIMITS.inRow, first.share * LIMITS.nearFirst)).map(({ command }) => command);
}
