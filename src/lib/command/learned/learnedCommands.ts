import type { PaletteCommand } from '../commandPaletteCore';
import { guessCommands, type CommandReader } from './commandReader';

let reader: CommandReader | null = null;
/** Until this is called, and when the file cannot be read, Ask knows only the words of its tables. */
export function useCommandReader(opened: CommandReader | null): void { reader = opened; }

const T = (name: string, value: number): number => Number((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name] ?? value);
/** One button: this share of the certainty, and this lead before the second. */
const SURE = T('L_SURE', 0.45), LEAD = T('L_LEAD', 0.2);
/** Two or three buttons, when together they hold this much and each at least the second number. */
const TOGETHER = T('L_TOGETHER', 0.5), EACH = T('L_EACH', 0.12);
/** More than this for "no command", and Ask stays quiet. */
const QUIET = T('L_QUIET', 0.35);
/** So sure that the tables' words, which name another command, only sounded alike. */
const OVERRULES = T('L_OVER', 0.8);

/** Tools and presets carry no catalog id of their own; it is their id, spelled the catalog's way. */
const catalogId = (command: PaletteCommand): string => command.automation?.id ?? `editor.${command.id.replaceAll(':', '.').toLowerCase()}`;

/** What the tables found and what the learned reader makes of the sentence, in one answer. */
export function offerWithLearned(commands: readonly PaletteCommand[], sentence: string, named: PaletteCommand[]): PaletteCommand[] {
  if (!reader) return named;
  const guesses = guessCommands(reader, sentence);
  const none = guesses.reduce((sum, { id, share }) => id.startsWith('none.') ? sum + share : sum, 0);
  const meant = guesses.flatMap(({ id, share }) => {
    const command = id.startsWith('none.') ? undefined : commands.find(one => catalogId(one) === id);
    return command ? [{ command, share }] : [];
  }).slice(0, 3);
  const [first, second] = meant;
  if (!first) return named;
  if (named.length > 0) return first.share >= OVERRULES && !named.includes(first.command) ? [first.command] : named;
  if (none > QUIET) return [];
  if (first.share >= SURE && first.share - (second?.share ?? 0) >= LEAD) return [first.command];
  const likely = meant.filter(({ share }) => share >= EACH);
  return likely.length > 1 && likely.reduce((sum, { share }) => sum + share, 0) >= TOGETHER ? likely.map(({ command }) => command) : [];
}
