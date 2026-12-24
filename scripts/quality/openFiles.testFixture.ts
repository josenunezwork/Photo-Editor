import { fstatSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The files under `root` this process still has open. It asks the system for its descriptors, so a handle nobody closed is
 * found at once and not only when a garbage collection happens to meet it, which Node reports as an error of no test.
 */
export function openFilesUnder(root: string): string[] {
  const key = (info: { dev: bigint; ino: bigint }) => `${info.dev}:${info.ino}`;
  const names = new Map<string, string>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    names.set(key(statSync(path, { bigint: true })), relative(root, path));
  }
  return readdirSync('/dev/fd').flatMap(fd => {
    // The listing names its own descriptor too, which is closed by now.
    try { return names.get(key(fstatSync(Number(fd), { bigint: true }))) ?? []; } catch { return []; }
  }).sort();
}
