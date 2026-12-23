import { readdir, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/**
 * Hand-written indexes exist so a reader never has to list a directory to find
 * out what is in it. An index that silently stops being complete is worse than
 * no index, so each one is gated on naming every required entry in its
 * directory. The check is presence of the bare entry name inside backticks or
 * a link target — the format of the row is the author's.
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
  /** Whether file entries are collected recursively, relative to `directory`. */
  readonly recursive?: boolean;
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
    // `draft-<lane>.md` is unnumbered until the lander numbers it and adds its row (scripts/adr-drafts.mjs).
    include: (name) => name.endsWith('.md') && name !== 'README.md' && !name.startsWith('draft-'),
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
  {
    index: 'docs/agents/README.md',
    directory: 'docs/agents',
    include: (name) => name.endsWith('.md') && name !== 'README.md',
  },
  {
    index: 'docs/benchmarks/README.md',
    directory: 'docs/benchmarks',
    include: (name) => name.endsWith('.md') && name !== 'README.md',
    recursive: true,
  },
  {
    // PLAN.md is the current-plan front door; its archive links are rooted at
    // docs/plan/ rather than beside the index itself.
    index: 'PLAN.md',
    directory: 'docs/plan',
    include: (name) => name.endsWith('.md') && name !== 'README.md',
  },
];

/** Index-relative target an index must use when linking an entry. */
export function indexEntryTarget(spec: DocumentationIndex, entry: string): string {
  const target = relative(dirname(spec.index), join(spec.directory, entry)).split(sep).join('/');
  return entry.endsWith('/') ? `${target}/` : target;
}

/** Entries that the directory holds but the index never names. */
export function unindexedEntries(
  indexSource: string,
  entries: readonly string[],
  entryTargets: Readonly<Record<string, string>> = {},
): string[] {
  return entries.filter(
    (name) => {
      const target = entryTargets[name] ?? name;
      return !indexSource.includes('`' + name + '`') && !indexSource.includes('](' + target + ')');
    },
  );
}

/** Exact backticked npm aliases in the Alias column of scripts/README.md tables. */
export function documentedPackageScriptAliases(indexSource: string): string[] {
  const aliases = new Set<string>();
  for (const line of indexSource.split('\n')) {
    if (!line.trimStart().startsWith('|')) continue;
    const cells = line.trim().replace(/^\|/u, '').replace(/\|$/u, '').split('|');
    const aliasCell = cells[1];
    if (!aliasCell) continue;
    for (const match of aliasCell.matchAll(/`([^`]+)`/gu)) aliases.add(match[1]!);
  }
  return [...aliases].sort();
}

/** Requires every package.json script key to have an exact Alias-column entry. */
export function assertPackageScriptAliasesIndexed(
  packageSource: string,
  indexSource: string,
): void {
  const parsed = JSON.parse(packageSource) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('package.json must contain an object.');
  }
  const scripts = (parsed as { scripts?: unknown }).scripts;
  if (!scripts || typeof scripts !== 'object' || Array.isArray(scripts)) {
    throw new Error('package.json must contain a scripts object.');
  }
  const scriptEntries = Object.entries(scripts);
  if (scriptEntries.some(([, command]) => typeof command !== 'string')) {
    throw new Error('package.json script commands must be strings.');
  }
  const documented = new Set(documentedPackageScriptAliases(indexSource));
  const missing = scriptEntries.map(([alias]) => alias).filter((alias) => !documented.has(alias)).sort();
  if (missing.length === 0) return;
  throw new Error(
    [
      'scripts/README.md does not list every package.json script in an Alias column. Add:',
      ...missing.map((alias) => `  - ${alias}`),
    ].join('\n'),
  );
}

export async function indexedDirectoryEntries(
  root: string,
  spec: DocumentationIndex,
): Promise<string[]> {
  async function collect(directory: string, prefix = ''): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true });
    const indexed: string[] = [];

    for (const entry of entries) {
      const name = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isFile() && spec.include(name)) {
        indexed.push(name);
      } else if (entry.isDirectory() && spec.recursive) {
        indexed.push(...await collect(join(directory, entry.name), name));
      } else if (entry.isDirectory() && spec.includeDirectory?.(entry.name) === true) {
        indexed.push(`${name}/`);
      }
    }

    return indexed;
  }

  return (await collect(join(root, spec.directory))).sort();
}

export function assertIndexComplete(spec: DocumentationIndex, indexSource: string, entries: readonly string[]): void {
  const entryTargets = Object.fromEntries(
    entries.map((entry) => [entry, indexEntryTarget(spec, entry)]),
  );
  const missing = unindexedEntries(indexSource, entries, entryTargets);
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
      // `src/…/` names a directory; a bare `src/…` names a source file (the glossary's
      // directory-homonym table lists `guards.ts`, `database.ts`, and the two automation stores).
      const expectedKind = reference.startsWith('src/')
        ? reference.endsWith('/')
          ? 'directory'
          : 'file'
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
      'docs/GLOSSARY.md names source paths or manual chapters that do not exist:',
      ...missing.map((path) => `  - ${path}`),
    ].join('\n'),
  );
}
