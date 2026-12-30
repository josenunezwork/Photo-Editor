import { fstatSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export function openFilesUnder(root: string): string[] {
  const key = (info: { dev: bigint; ino: bigint }) => `${info.dev}:${info.ino}`;
  const names = new Map<string, string>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    names.set(key(statSync(path, { bigint: true })), relative(root, path));
  }
  return readdirSync('/dev/fd').flatMap(fd => {
    try { return names.get(key(fstatSync(Number(fd), { bigint: true }))) ?? []; } catch { return []; }
  }).sort();
}
