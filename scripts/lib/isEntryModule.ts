import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VITE_NODE_LAUNCHER = /^vite-node(?:\.m?js)?$/u;

function samePath(a: string, b: string): boolean {
  if (resolve(a) === resolve(b)) return true;
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

/** The command line of this process as the OS reports it, or '' when it cannot be read. */
function ownCommandLine(): string {
  const result = spawnSync('ps', ['-o', 'command=', '-p', String(process.pid)], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout : '';
}

/**
 * True when `moduleUrl` (pass `import.meta.url`) is the program being run, under node, tsx, `vite-node --script`
 * and plain `vite-node <file>`.
 *
 * `vite-node <file>` without --script overwrites argv[1] with its own bin and drops the file, so the usual
 * argv[1] === this-file test never matches and a CLI silently prints nothing. In that case the module is the entry
 * only if the process command line names it; a module that another script imported under vite-node is not.
 * Under vitest argv[1] is the vitest bin, so this is false.
 */
export function isEntryModule(
  moduleUrl: string,
  argv: readonly string[] = process.argv,
  commandLine: () => string = ownCommandLine,
): boolean {
  const entry = argv[1];
  if (!entry) return false;
  const self = fileURLToPath(moduleUrl);
  if (samePath(entry, self)) return true;
  if (!VITE_NODE_LAUNCHER.test(basename(entry))) return false;
  const line = commandLine();
  if (!line) return false;
  const relativePath = relative(process.cwd(), self);
  return line.includes(self) || (relativePath !== '' && !relativePath.startsWith('..') && line.includes(relativePath));
}
