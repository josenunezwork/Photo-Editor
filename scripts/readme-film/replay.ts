import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** A finished run of the command line, kept to be shown again: `run.json` in a folder of its own, beside the pictures it names. */
export interface SavedRun {
  readonly command: string;
  /** What the run printed, word for word; lines may be left out, never changed. */
  readonly said: readonly string[];
  readonly seconds: number;
  readonly before: readonly string[];
  readonly after: readonly string[];
}

export const runFolder = (env: NodeJS.ProcessEnv = process.env): string => env.GIMPSHOP_FILM_RUNS ?? join(homedir(), '.gimpshop-tools/film-runs');

const SAFE = /^[a-z0-9][a-z0-9.-]*$/;

export function inWords(seconds: number): string {
  const whole = Math.round(seconds);
  return whole < 90 ? `${whole.toString()} seconds` : `${Math.floor(whole / 60).toString()} min ${(whole % 60).toString()} s`;
}

export async function readRun(name: string, folder = runFolder()): Promise<SavedRun & { readonly pictures: Readonly<Record<string, string>> }> {
  const run = JSON.parse(await readFile(join(folder, name, 'run.json'), 'utf8')) as SavedRun;
  if (/\/Users\/|\/home\//.test([run.command, ...run.said].join('\n'))) throw new Error(`The saved run "${name}" names a folder of this Mac.`);
  const pictures: Record<string, string> = {};
  for (const file of [...run.before, ...run.after]) {
    if (!SAFE.test(file)) throw new Error(`Not a picture of a saved run: ${file}`);
    const bytes = await readFile(join(folder, name, file));
    pictures[file] = `data:image/${file.endsWith('.png') ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`;
  }
  return { ...run, pictures };
}
