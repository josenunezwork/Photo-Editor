import { lstatSync, readdirSync, rmSync } from 'node:fs';
import * as nodePath from 'node:path';

/** Longer than any run that owns such a folder. */
const STALE_MS = 60 * 60_000;

/** Removes the folders with this prefix that a crash or a power cut left behind: they hold a person's photos. */
export function sweepStaleTempFolders(root: string, prefix: string): void {
  let names: string[];
  try { names = readdirSync(root); } catch { return; }
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const path = nodePath.join(root, name);
    try { if (Date.now() - lstatSync(path).mtimeMs > STALE_MS) rmSync(path, { recursive: true, force: true }); } catch { /* The next start tries again. */ }
  }
}
