import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { importedFiles } from './gate/importedFiles.mjs';

/** Files a checker has already read and found nothing in. A file with any finding is never recorded: it is read again. */
export interface CleanFiles {
  has: (file: string, source: string) => boolean;
  add: (file: string, source: string) => void;
  /** Keeps only the files asked about or added in this run, so the record never outgrows the tree. */
  save: () => void;
}

const FOLDER = 'node_modules/.cache/gimpshop-clean-files';

/**
 * Digest of everything that decides a checker's answer apart from the file it reads: its own source and all it imports,
 * the installed packages and the Node version. Any change to one of them starts from an empty record.
 */
export function checkerDigest(root: string, seeds: readonly string[]): string {
  const hash = createHash('sha256').update(process.version);
  for (const file of [...importedFiles([...seeds], root), 'package-lock.json'].sort()) {
    let text: string;
    // The import scan also lists the paths a specifier could have meant.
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
