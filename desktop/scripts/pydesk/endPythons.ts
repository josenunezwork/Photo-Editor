/** Ends desks from outside, whatever their cell is at: a cell may run for minutes, and holds its memory as long. */
import type { ChildProcess } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { realpath } from 'node:fs/promises';

const MADE = 'child_process';
const isRunning = ({ exitCode, pid, signalCode }: ChildProcess): boolean => pid !== undefined && exitCode === null && signalCode === null;

export interface StartedDesks {
  /** The Pythons that run for the desk of this folder; with `isDeep` also for the desks in folders under it. */
  readonly of: (folder: string, isDeep?: boolean) => Promise<readonly ChildProcess[]>;
  readonly end: (folder: string, isDeep?: boolean) => Promise<void>;
  readonly close: () => void;
}
/**
 * Knows every desk that is started until `close`. Node tells of each process as it makes it, and the process itself is kept: what has ended is never mistaken
 * for a program that got its number since, and a folder is known by what the desk was started with, not by how another tool spells its name.
 */
export function watchDesks(): StartedDesks {
  const started = new Set<ChildProcess>();
  const keep = (told: unknown): void => { for (const one of started) if (one.pid !== undefined && !isRunning(one)) started.delete(one); started.add((told as { readonly process: ChildProcess }).process); };
  subscribe(MADE, keep);
  const of: StartedDesks['of'] = async (folder, isDeep = false) => {
    const home = await realpath(folder).catch(() => folder), own = `FOLDER=${home}`;
    return [...started].filter((one) => isRunning(one) && one.spawnargs.some((arg) => arg === own || (isDeep && arg.startsWith(`${own}/`))));
  };
  return { of, end: async (folder, isDeep) => { for (const one of await of(folder, isDeep)) one.kill('SIGKILL'); }, close: () => { unsubscribe(MADE, keep); started.clear(); } };
}
