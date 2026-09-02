import { readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * Four hand-written indexes exist so a reader never has to list a directory to
 * find out what is in it: `.codex/README.md` (milestone specs),
 * `docs/adr/README.md` (decision records), `scripts/README.md` (script → npm
 * alias), and `docs/README.md` (the whole documentation tree). An index that
 * silently stops being complete is worse than no index, so each one is gated on
 * naming every required entry in its directory. The check is presence of the
 * bare entry name inside backticks or a link target — the format of the row is
 * the author's.
 */
export interface DocumentationIndex {
  /** Repository-relative index file. */
  readonly index: string;
  /** Repository-relative directory whose entries the index must name. */
  readonly directory: string;
  /** Which files must appear. */
  readonly include: (name: string) => boolean;
  /** Which child directories must appear; omitted by file-only indexes. */
  readonly includeDirectory?: (name: string) => boolean;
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
  {
    index: 'docs/README.md',
    directory: 'docs',
    include: (name) => name.endsWith('.md'),
    includeDirectory: () => true,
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
    .filter(
      (entry) =>
        (entry.isFile() && spec.include(entry.name))
        || (entry.isDirectory() && spec.includeDirectory?.(entry.name) === true),
    )
    .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
    .sort();
}

export function assertIndexComplete(spec: DocumentationIndex, indexSource: string, entries: readonly string[]): void {
  const missing = unindexedEntries(indexSource, entries);
  if (missing.length > 0) {
    const entryKind = spec.includeDirectory ? 'entry' : 'file';
    throw new Error(
      [
        `${spec.index} does not list every ${entryKind} in ${spec.directory}/. Add a row for:`,
        ...missing.map((name) => `  - ${name}`),
      ].join('\n'),
    );
  }
}

/** Backticked source and manual paths in glossary table cells. */
export function glossaryReferencePaths(glossarySource: string): string[] {
  const paths = new Set<string>();
  for (const line of glossarySource.split('\n')) {
    if (!line.trimStart().startsWith('|')) continue;
    for (const match of line.matchAll(/`((?:src\/|docs\/manual\/)[^`]+)`/g)) {
      paths.add(match[1]!);
    }
  }
  return [...paths].sort();
}

/** Glossary paths that do not resolve to a current repository entry. */
export async function missingGlossaryPaths(
  root: string,
  references: readonly string[],
): Promise<string[]> {
  const resolvedRoot = await realpath(root);
  const missing = await Promise.all(
    references.map(async (reference) => {
      const parts = reference.split('/');
      const expectedKind = reference.startsWith('src/') && reference.endsWith('/')
        ? 'directory'
        : reference.startsWith('docs/manual/') && reference.endsWith('.md')
          ? 'file'
          : null;
      if (!expectedKind || parts.includes('.') || parts.includes('..')) return reference;

      try {
        const resolvedReference = await realpath(resolve(resolvedRoot, reference));
        const relativeReference = relative(resolvedRoot, resolvedReference);
        const isInsideRoot = relativeReference === ''
          || (relativeReference !== '..'
            && !relativeReference.startsWith(`..${sep}`)
            && !isAbsolute(relativeReference));
        if (!isInsideRoot) return reference;

        const referenceStat = await stat(resolvedReference);
        const hasExpectedKind = expectedKind === 'directory'
          ? referenceStat.isDirectory()
          : referenceStat.isFile();
        return hasExpectedKind ? null : reference;
      } catch {
        return reference;
      }
    }),
  );
  return missing.filter((reference): reference is string => reference !== null);
}

export function assertGlossaryPathsExist(missing: readonly string[]): void {
  if (missing.length === 0) return;
  throw new Error(
    [
      'docs/GLOSSARY.md names source directories or manual chapters that do not exist:',
      ...missing.map((path) => `  - ${path}`),
    ].join('\n'),
  );
}
