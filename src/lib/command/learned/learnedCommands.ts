import type { PaletteCommand } from '../commandPaletteCore';
import { guessCommands, type CommandReader } from './commandReader';

let reader: CommandReader | null = null;
/** Until this is called, and when the file cannot be read, Ask knows only the words of its tables. */
export function useCommandReader(opened: CommandReader | null): void { reader = opened; }

export const LIMITS = {
  /** One button: this share of the certainty, and this lead before the second. */
  sure: 0.45, lead: 0.2,
  /** Two or three buttons, when together they hold this much and each at least the second number. */
  together: 0.6, each: 0.12,
  /** More than this for "no command", and Ask stays quiet. */
  quiet: 0.35,
  /** So sure that the tables' words, which name another command, only sounded alike. */
  overrules: 0.5,
  /** So sure that a wish which reads like one for a new picture is a job of the app after all. */
  noPicture: 0.6,
};

/** Tools and presets carry no catalog id of their own; it is their id, spelled the catalog's way. */
const catalogId = (command: PaletteCommand): string => command.automation?.id ?? `editor.${command.id.replaceAll(':', '.').toLowerCase()}`;
const isNone = (id: string): boolean => id.startsWith('none.');

/** Whether the words mean one of the app's own jobs beyond doubt, though they may read like a wish for a new picture ("get rid of the fog"). */
export function surelyMeansACommand(sentence: string): boolean {
  const first = reader && guessCommands(reader, sentence)[0];
  return !!first && !isNone(first.id) && first.share >= LIMITS.noPicture;
}

/** What the tables found and what the learned reader makes of the sentence, in one answer. */
export function offerWithLearned(commands: readonly PaletteCommand[], sentence: string, named: PaletteCommand[]): PaletteCommand[] {
  if (!reader) return named;
  const guesses = guessCommands(reader, sentence);
  const none = guesses.reduce((sum, { id, share }) => isNone(id) ? sum + share : sum, 0);
  const meant = guesses.filter(({ id }) => !isNone(id)).slice(0, 3).flatMap(({ id, share }) => {
    const command = commands.find(one => catalogId(one) === id);
    return command ? [{ command, share }] : [];
  });
  const [first, second] = meant;
  if (!first) return named;
  if (named.length > 0) return first.share >= LIMITS.overrules && !named.includes(first.command) ? [first.command] : named;
  if (none > LIMITS.quiet) return [];
  if (first.share >= LIMITS.sure && first.share - (second?.share ?? 0) >= LIMITS.lead) return [first.command];
  const likely = meant.filter(({ share }) => share >= LIMITS.each);
  return likely.length > 1 && likely.reduce((sum, { share }) => sum + share, 0) >= LIMITS.together ? likely.map(({ command }) => command) : [];
}
