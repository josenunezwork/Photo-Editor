import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { importedFiles } from './gate/importedFiles.mjs';

export interface CleanFiles {
  has: (file: string, source: string) => boolean;
  add: (file: string, source: string) => void;
  /** Keeps only the files asked about or added in this run, so the record never outgrows the tree. */
  save: () => void;
}

const FOLDER = 'node_modules/.cache/gimpshop-clean-files';

export function checkerDigest(root: string, seeds: readonly string[]): string {
  const hash = createHash('sha256').update(process.version);
  for (const file of [...importedFiles([...seeds], root), 'package-lock.json'].sort()) {
    let text: string;
    try { text = readFileSync(join(root, file), 'utf8'); } catch { continue; }
    hash.update(`\0${file}\0${text}`);
  }
  return hash.digest('hex');
}

export function openCleanFiles(root: string, name: string, seeds: readonly string[]): CleanFiles {
  const path = join(root, FOLDER, `${name}.json`);
  const checker = checkerDigest(root, seeds);
  let recorded = new Set<string>();
  try {
    const stored = JSON.parse(readFileSync(path, 'utf8')) as { checker?: unknown; clean?: unknown };
    if (stored.checker === checker && Array.isArray(stored.clean)) recorded = new Set(stored.clean as string[]);
  } catch { /* No record yet, or an unreadable one: every file is read. */ }
  const current = new Set<string>();
  const keyOf = (file: string, source: string): string => createHash('sha256').update(`${file}\0${source}`).digest('hex');
  return {
    has(file, source) {
      const key = keyOf(file, source);
      if (!recorded.has(key)) return false;
      current.add(key);
      return true;
    },
    add(file, source) { current.add(keyOf(file, source)); },
    save() {
      mkdirSync(dirname(path), { recursive: true });
      const temporary = `${path}.${String(process.pid)}`;
      writeFileSync(temporary, JSON.stringify({ checker, clean: [...current].sort() }));
      renameSync(temporary, path);
    },
  };
}
