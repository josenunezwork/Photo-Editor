import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Three hand-written indexes exist so a reader never has to list a directory to
 * find out what is in it: `.codex/README.md` (milestone specs), `docs/adr/README.md`
 * (decision records), and `scripts/README.md` (script → npm alias). An index that
 * silently stops being complete is worse than no index, so each one is gated on
 * naming every file in its directory. The check is presence of the bare file name
 * inside backticks or a link target — the format of the row is the author's.
 */
export interface DocumentationIndex {
  /** Repository-relative index file. */
  readonly index: string;
  /** Repository-relative directory whose entries the index must name. */
  readonly directory: string;
  /** Which directory entries must appear. */
  readonly include: (name: string) => boolean;
}

export const DOCUMENTATION_INDEXES: readonly DocumentationIndex[] = [
  {
    index: '.codex/README.md',
    directory: '.codex',
    include: (name) => name.endsWith('.md') && name !== 'README.md',
  },
  {
    index: 'docs/adr/README.md',
    directory: 'docs/adr',
    include: (name) => name.endsWith('.md') && name !== 'README.md',
  },
  {
    index: 'scripts/README.md',
    directory: 'scripts',
    include: (name) =>
      /\.(?:ts|mjs|cjs|js|sh)$/.test(name) && !/\.test\.[cm]?[jt]s$/.test(name) && name !== 'README.md',
  },
];

/** Entries that the directory holds but the index never names. */
export function unindexedEntries(indexSource: string, entries: readonly string[]): string[] {
  return entries.filter(
    (name) => !indexSource.includes('`' + name + '`') && !indexSource.includes('](' + name + ')'),
  );
}

export async function indexedDirectoryEntries(
  root: string,
  spec: DocumentationIndex,
): Promise<string[]> {
  const names = await readdir(join(root, spec.directory), { withFileTypes: true });
  return names
    .filter((entry) => entry.isFile() && spec.include(entry.name))
    .map((entry) => entry.name)
    .sort();
}

export function assertIndexComplete(spec: DocumentationIndex, indexSource: string, entries: readonly string[]): void {
  const missing = unindexedEntries(indexSource, entries);
  if (missing.length > 0) {
    throw new Error(
      [
        `${spec.index} does not list every file in ${spec.directory}/. Add a row for:`,
        ...missing.map((name) => `  - ${name}`),
      ].join('\n'),
    );
  }
}
