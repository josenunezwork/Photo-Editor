// Where the files opened from Finder were, so that Recents can open one again and Show in Finder can point at it. The
// page never sees a path: it says which names Recents still lists, and any other is forgotten. Kept in the app's own
// data folder, readable by this account alone, and never sent anywhere.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import * as nodePath from 'node:path';

import { DESKTOP_MAX_KEPT_FILES, isSafeFileName } from '../../src/lib/platform/host/desktopBridgeContract';

export interface OpenedPaths {
  /** The file was opened. Nothing is written until Recents lists it. */
  remember(path: string): void;
  find(name: string): string | null;
  /** Recents lists these now. Answers which of them can be opened again. */
  keep(names: readonly string[]): string[];
}

function readStored(file: string): [string, string][] {
  try {
    const stored: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(stored)) return [];
    return stored.slice(0, DESKTOP_MAX_KEPT_FILES)
      .filter((path): path is string => typeof path === 'string' && nodePath.isAbsolute(path) && isSafeFileName(nodePath.basename(path)))
      .map(path => [nodePath.basename(path), path]);
  } catch {
    return [];
  }
}

export function createOpenedPaths(file: string, exists: (path: string) => boolean): OpenedPaths {
  const listed = new Map(readStored(file));
  /** Opened, but not seen in Recents yet: a list sent meanwhile must not drop them. */
  const fresh = new Map<string, string>();
  let written = JSON.stringify([...listed.values()]);
  return {
    remember: (path) => { fresh.set(nodePath.basename(path), path); },
    find: name => fresh.get(name) ?? listed.get(name) ?? null,
    keep: (names) => {
      const before = new Map(listed);
      listed.clear();
      for (const name of names) {
        const path = fresh.get(name) ?? before.get(name);
        fresh.delete(name);
        if (path !== undefined) listed.set(name, path);
      }
      const next = JSON.stringify([...listed.values()]);
      if (next !== written) {
        try {
          writeFileSync(`${file}.new`, next, { mode: 0o600 });
          renameSync(`${file}.new`, file);
          written = next;
        } catch { /* Then they are known until the app quits. */ }
      }
      return [...listed].filter(([, path]) => exists(path)).map(([name]) => name);
    },
  };
}
