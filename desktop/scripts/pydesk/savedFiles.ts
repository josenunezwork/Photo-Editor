/** Which of the files that a program saved are for the person: what cg.finish was given, and all else it saved. The folder is the program's own, so this looks only once its Python has ended, and follows no link. */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

/** Its name says that it is not for the person: `_mask.png`, `tmp-1.png`, `rim_debug.png`, `view2.png`. */
const SCRATCH = /^[._~]|(?:^|[^a-z])(?:tmp|temp|scratch|debug)(?:[^a-z]|$)|^views?[^a-z]*\.[a-z]+$/iu;
/** What cg.finish calls a picture that came to it without a name. */
const UNNAMED = /^result(?:-\d+)?\.png$/u, MOST_FILES = 200, MOST_DEEP = 3;

const printOf = async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex');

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
export async function savedFor(work: string, finished: readonly string[], note: string): Promise<{ readonly files: readonly string[]; readonly beside: readonly string[]; readonly called: ReadonlyMap<string, string> }> {
  const all = await filesIn(work), prints = new Map<string, string>(), called = new Map<string, string>();
  for (const name of all) prints.set(name, await printOf(join(work, name)));
  const isMeant = (name: string): boolean => !name.split('/').some((part) => SCRATCH.test(part)) || note.includes(basename(name));
  for (const name of finished) called.set(name, (UNNAMED.test(name) ? all.find((other) => other !== name && !UNNAMED.test(other) && isMeant(other) && prints.get(other) === prints.get(name)) : null) ?? name);
  const files = new Set(called.values());
  return { files: [...files], beside: all.filter((name) => !files.has(name) && !finished.includes(name) && isMeant(name)), called };
}
