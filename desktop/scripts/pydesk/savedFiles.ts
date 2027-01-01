/** Which of the files that a program saved are for the person: what cg.finish was given, and all else it saved. The folder is the program's own, so this looks only once its Python has ended, and follows no link. */
import { readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { isNamedForPerson } from './forPerson';
import { printOf } from './handIn';

/** Its name says that it is not for the person: `_mask.png`, `tmp-1.png`, `rim_debug.png`, `view2.png`. */
const SCRATCH = /^[._~]|(?:^|[^a-z])(?:tmp|temp|scratch|debug)(?:[^a-z]|$)|^views?[^a-z]*\.[a-z]+$/iu;
/** What cg.finish calls a picture that came to it without a name. */
const UNNAMED = /^result(?:-\d+)?\.png$/u, MOST_DEEP = 3;
/** 31 December 2026. A program in a loop could save without end, and each file is written anew for the person. It lets through 300 photos in five sizes, a film of a minute as single pictures, and a catalog of 1,800 cards. */
export const MOST_FILES = 2000;

/** Every plain file in there, also in folders of it, by its name from there. */
export async function filesIn(folder: string, deep = MOST_DEEP): Promise<readonly string[]> {
  const found: string[] = [];
  for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isFile()) found.push(entry.name);
    else if (entry.isDirectory() && deep > 1) found.push(...(await filesIn(join(folder, entry.name), deep - 1)).map((name) => join(entry.name, name)));
  }
  return found.slice(0, MOST_FILES);
}

/** `files`: what cg.finish handed over, and a picture that the program itself saved under a name only under that one; `called` says which. `beside`: all else, unless its name says that it is scratch and the note does not name it. */
export async function savedFor(work: string, finished: readonly string[], note: string, signal?: AbortSignal): Promise<{ readonly files: readonly string[]; readonly beside: readonly string[]; readonly called: ReadonlyMap<string, string>; /** That there are still others, for the person. */ readonly more: readonly string[] }> {
  const all = await filesIn(work), called = new Map<string, string>(), prints = new Map<string, Promise<string>>(), at = (name: string): string => join(work, name);
  const isSame = async (one: string, other: string): Promise<boolean> => {
    const [size, its] = await Promise.all([one, other].map((name) => stat(at(name)).then(({ size }) => size, () => null)));
    if (size === null || size !== its) return false;
    const print = (name: string): Promise<string> => { const own = prints.get(name) ?? printOf(at(name), signal); prints.set(name, own); return own; };
    return await print(one) === await print(other);
  };
  const isMeant = (name: string): boolean => !name.split('/').some((part) => SCRATCH.test(part)) || note.includes(basename(name));
  for (const name of finished) {
    called.set(name, name);
    if (UNNAMED.test(name)) for (const other of all) if (!UNNAMED.test(other) && isNamedForPerson(other) && isMeant(other) && await isSame(name, other)) { called.set(name, other); break; }
  }
  const files = new Set(called.values());
  return { files: [...files], beside: all.filter((name) => !files.has(name) && !finished.includes(name) && isMeant(name)), called, more: all.length < MOST_FILES ? [] : [`more files than ${MOST_FILES}, which is the most at once`] };
}
