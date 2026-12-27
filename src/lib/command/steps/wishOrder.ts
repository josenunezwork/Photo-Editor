import type { PaletteCommand } from '@/lib/command/commandPaletteCore';

/** Cut before it is made smaller, made smaller before it is sharpened: the other way round the photo loses detail twice. */
const STAGES: readonly RegExp[] = [/crop|\btrim\b/u, /image[.:-]size/u, /sharpen|unsharp/u];
const SAVES = /(?:^|[.:])(?:file[.:](?:export|quick-export|save-project|print|copy-to-clipboard|share))/u;
const idOf = (command: PaletteCommand): string => (command.automation?.id ?? command.id).toLowerCase();
const stageOf = (command: PaletteCommand): number => (command.group === 'Layer' ? -1 : STAGES.findIndex(stage => stage.test(idOf(command))));

/** "Export it, then crop it" and "save a copy first": the file is meant to be written before the rest. */
const SAVED_FIRST = /^(?:please )?(?:first,? )?(?:save|export|download|print)\b[^,;]*?(?:,| and|;)? (?:then|after that|afterwards)\b/iu;
export const isSavedFirst = (message: string): boolean => SAVED_FIRST.test(message.trim());

/** The jobs in the order in which they should be done. A job without a stage keeps its place; saving comes last, unless it was asked for first. */
export function inWorkingOrder<T extends { readonly command: PaletteCommand }>(jobs: readonly T[], savedFirst = false): T[] {
  const staged = jobs.filter(({ command }) => stageOf(command) >= 0).sort((one, other) => stageOf(one.command) - stageOf(other.command));
  const placed = jobs.map(job => (stageOf(job.command) >= 0 ? staged.shift()! : job));
  const isSave = ({ command }: T): boolean => SAVES.test(idOf(command));
  if (savedFirst) return placed;
  return [...placed.filter(job => !isSave(job)), ...placed.filter(isSave)];
}
