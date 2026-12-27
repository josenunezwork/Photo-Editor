import type { PaletteCommand } from '@/lib/command/commandPaletteCore';

/** Cut before it is made smaller, made smaller before it is sharpened: the other way round the photo loses detail twice. */
const STAGES: readonly RegExp[] = [/crop|\btrim\b/u, /image[.:-]size/u, /sharpen|unsharp/u];
const SAVES = /(?:^|[.:])(?:file[.:](?:export|quick-export|save-project|print|copy-to-clipboard|share))/u;
const idOf = (command: PaletteCommand): string => (command.automation?.id ?? command.id).toLowerCase();
const stageOf = (command: PaletteCommand): number => (command.group === 'Layer' ? -1 : STAGES.findIndex(stage => stage.test(idOf(command))));

/** The jobs in the order in which they should be done. A job without a stage keeps its place; saving comes last. */
export function inWorkingOrder<T extends { readonly command: PaletteCommand }>(jobs: readonly T[]): T[] {
  const staged = jobs.filter(({ command }) => stageOf(command) >= 0).sort((one, other) => stageOf(one.command) - stageOf(other.command));
  const placed = jobs.map(job => (stageOf(job.command) >= 0 ? staged.shift()! : job));
  const isSave = ({ command }: T): boolean => SAVES.test(idOf(command));
  return [...placed.filter(job => !isSave(job)), ...placed.filter(isSave)];
}
