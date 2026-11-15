import { lstat, readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Architecture-map match contract:
 *
 * - A documented source directory is covered by an exact `src/...` path token
 *   (trailing slash optional), or by an exact backticked basename such as
 *   `pixelOps/` when that basename identifies only one documented directory.
 *   A file below a directory and a broad `/**` glob do not cover child
 *   directories: each architectural boundary must be named deliberately.
 * - Repository path tokens start at a non-path boundary with `src/` or
 *   `scripts/` and continue to whitespace, a backtick, a quote, or an angle
 *   bracket. Markdown closing punctuation plus `#fragment` / `:line:column`
 *   suffixes are not part of the path. Segments may contain letters, digits,
 *   `.`, `_`, `@`, or `-`; only a terminal `/**` glob is supported. Any other
 *   wildcard, punctuation, empty segment, or `.` / `..` segment is invalid.
 * - Every extracted repository path must resolve inside the repository and
 *   exist on disk. Relative labels that do not start with `src/` or `scripts/`
 *   are coverage hints only; they are not existence-checked paths.
 */

const root = fileURLToPath(new URL('../', import.meta.url));
const AGGREGATE_IMPORT_MARKER = Symbol.for('gimpshop.check-architecture-map.aggregate-import');

const REPOSITORY_PATH_CANDIDATE_PATTERN =
  /(^|[^A-Za-z0-9_@./-])((?:src|scripts)\/[^\s`"'<>]*)/gu;
const BACKTICKED_DIRECTORY_BASENAME_PATTERN = /`([A-Za-z0-9._-]+\/)`/gu;

/**
 * Directories with no product, build, test, or compiler flow may be exempted
 * here, with a durable reason. The current documented tree needs no exemption:
 * assets, test support, and ambient types all have named consumers in the map.
 */
export const ARCHITECTURE_DIRECTORY_EXEMPTIONS: Readonly<Record<string, string>> = {};

export interface ArchitectureMapDiff {
  invalidPaths: string[];
  missingDirectories: string[];
  missingPaths: string[];
  staleExemptions: string[];
}

export interface ArchitectureMapSummary {
  documentedDirectoryCount: number;
  checkedDirectoryCount: number;
  checkedPathCount: number;
}

export interface CheckArchitectureMapOptions {
  completeness?: boolean;
  repositoryRoot?: string;
  architectureSource?: string;
  agentsSource?: string;
  documentedDirectories?: readonly string[];
  directoryExemptions?: Readonly<Record<string, string>>;
  pathExists?: (repositoryPath: string) => boolean | Promise<boolean>;
}

export function documentedSourceDirectories(agentsSource: string): string[] {
  const sectionStart = agentsSource.indexOf('## Directory layout');
  if (sectionStart < 0) {
    throw new Error('check-docs: docs/DIRECTORY_LAYOUT.md has no ## Directory layout section');
  }

  const sectionEnd = agentsSource.indexOf('\n## ', sectionStart + 1);
  const section = agentsSource.slice(sectionStart, sectionEnd < 0 ? undefined : sectionEnd);
  const fenceStart = section.indexOf('```');
  const fenceEnd = section.indexOf('```', fenceStart + 3);
  if (fenceStart < 0 || fenceEnd < 0) {
    throw new Error('check-docs: docs/DIRECTORY_LAYOUT.md has no fenced tree block');
  }

  const paths: string[] = [];
  const parents: string[] = [];
  const tree = section.slice(fenceStart + 3, fenceEnd);
  for (const line of tree.split('\n')) {
    const match = line.match(/^(\s*)([^\s/]+)\/(.*)$/);
    if (!match) {
      if (/^\s*[^#].*\//.test(line)) {
        throw new Error(`check-docs: malformed Directory layout entry: ${JSON.stringify(line)}`);
      }
      continue;
    }

    const name = match[2] ?? '';
    const suffix = match[3]?.trim() ?? '';
    if (!name || /\s/.test(name) || (suffix && !suffix.startsWith('#'))) {
      throw new Error(`check-docs: malformed Directory layout entry: ${JSON.stringify(line)}`);
    }

    const indentation = match[1] ?? '';
    if (indentation.includes('\t') || indentation.length % 2 !== 0) {
      throw new Error(`check-docs: invalid Directory layout indentation: ${JSON.stringify(line)}`);
    }

    const depth = indentation.length / 2;
    parents.length = depth;
    const parent = parents[depth - 1];
    if (depth > 0 && !parent) {
      throw new Error(`check-docs: orphaned Directory layout entry: ${JSON.stringify(line)}`);
    }

    const path = parent ? `${parent}/${name}` : name;
    parents[depth] = path;
    paths.push(path);
  }

  if (paths[0] !== 'src') {
    throw new Error('check-docs: docs/DIRECTORY_LAYOUT.md tree must start with src/');
  }
  return [...new Set(paths)].sort();
}

interface ArchitecturePathInventory {
  invalidPaths: string[];
  paths: string[];
}

function withoutMarkdownSuffix(reference: string): string {
  let normalized = reference;
  let previous = '';
  while (normalized !== previous) {
    previous = normalized;
    normalized = normalized.replace(/[),;:!\]}]+$/u, '');
    if (
      normalized.endsWith('.')
      && !normalized.endsWith('..')
      && !normalized.endsWith('/.')
    ) normalized = normalized.slice(0, -1);
    normalized = normalized.replace(/(?:#[A-Za-z0-9._-]+|:\d+(?::\d+)?)$/u, '');
  }
  return normalized;
}

function normalizeRepositoryPath(reference: string): string | null {
  let normalized = withoutMarkdownSuffix(reference);
  if (normalized.endsWith('/**')) normalized = normalized.slice(0, -3);
  else if (normalized.endsWith('/')) normalized = normalized.slice(0, -1);

  const segments = normalized.split('/');
  if (!['src', 'scripts'].includes(segments[0] ?? '')) return null;
  if (segments.some((segment) => (
    !segment
    || segment === '.'
    || segment === '..'
    || !/^[A-Za-z0-9@._-]+$/u.test(segment)
  ))) return null;
  return normalized;
}

function architecturePathInventory(architectureSource: string): ArchitecturePathInventory {
  const invalidPaths = new Set<string>();
  const paths = new Set<string>();

  for (const match of architectureSource.matchAll(REPOSITORY_PATH_CANDIDATE_PATTERN)) {
    const reference = match[2];
    if (!reference) continue;
    const normalized = normalizeRepositoryPath(reference);
    if (normalized) paths.add(normalized);
    else invalidPaths.add(withoutMarkdownSuffix(reference));
  }

  return {
    invalidPaths: [...invalidPaths].sort(),
    paths: [...paths].sort(),
  };
}

/** Exact, normalized `src/...` and `scripts/...` path tokens in Markdown. */
export function architecturePathReferences(architectureSource: string): string[] {
  return architecturePathInventory(architectureSource).paths;
}

/** Rooted path tokens which do not conform to the documented match contract. */
export function invalidArchitecturePathReferences(architectureSource: string): string[] {
  return architecturePathInventory(architectureSource).invalidPaths;
}

function backtickedDirectoryBasenames(architectureSource: string): Set<string> {
  return new Set(
    [...architectureSource.matchAll(BACKTICKED_DIRECTORY_BASENAME_PATTERN)]
      .map((match) => match[1]!.slice(0, -1)),
  );
}

function directoryBasename(directory: string): string {
  return directory.slice(directory.lastIndexOf('/') + 1);
}

export function missingArchitectureDirectories(
  architectureSource: string,
  documentedDirectories: readonly string[],
  directoryExemptions: Readonly<Record<string, string>> = ARCHITECTURE_DIRECTORY_EXEMPTIONS,
): string[] {
  const fullPathMentions = new Set(architecturePathReferences(architectureSource));
  const basenameMentions = backtickedDirectoryBasenames(architectureSource);
  const basenameCounts = new Map<string, number>();

  for (const directory of documentedDirectories) {
    const basename = directoryBasename(directory);
    basenameCounts.set(basename, (basenameCounts.get(basename) ?? 0) + 1);
  }

  return [...new Set(documentedDirectories)].sort().filter((directory) => {
    if (directory in directoryExemptions || fullPathMentions.has(directory)) return false;
    const basename = directoryBasename(directory);
    return basenameCounts.get(basename) !== 1 || !basenameMentions.has(basename);
  });
}

function isContainedRepositoryPath(repositoryRoot: string, repositoryPath: string): boolean {
  const parts = repositoryPath.split('/');
  if (!['src', 'scripts'].includes(parts[0] ?? '')) return false;
  if (parts.some((part) => part === '.' || part === '..' || part.includes('*'))) return false;

  const absolutePath = resolve(repositoryRoot, repositoryPath);
  const relativePath = relative(repositoryRoot, absolutePath);
  return relativePath === ''
    || (relativePath !== '..'
      && !relativePath.startsWith(`..${sep}`)
      && !isAbsolute(relativePath));
}

async function repositoryPathExists(repositoryRoot: string, repositoryPath: string): Promise<boolean> {
  if (!isContainedRepositoryPath(repositoryRoot, repositoryPath)) return false;
  try {
    await lstat(resolve(repositoryRoot, repositoryPath));
    return true;
  } catch {
    return false;
  }
}

export async function architectureMapDiff(
  architectureSource: string,
  documentedDirectories: readonly string[],
  pathExists: (repositoryPath: string) => boolean | Promise<boolean>,
  directoryExemptions: Readonly<Record<string, string>> = ARCHITECTURE_DIRECTORY_EXEMPTIONS,
): Promise<ArchitectureMapDiff> {
  const references = architecturePathReferences(architectureSource);
  const missing = await Promise.all(
    references.map(async (reference) => await pathExists(reference) ? null : reference),
  );
  const documentedSet = new Set(documentedDirectories);

  return {
    invalidPaths: invalidArchitecturePathReferences(architectureSource),
    missingDirectories: missingArchitectureDirectories(
      architectureSource,
      documentedDirectories,
      directoryExemptions,
    ),
    missingPaths: missing.filter((reference): reference is string => reference !== null),
    staleExemptions: Object.keys(directoryExemptions)
      .filter((directory) => !documentedSet.has(directory))
      .sort(),
  };
}

export function assertArchitectureMapDiff(diff: ArchitectureMapDiff): void {
  if (
    diff.invalidPaths.length === 0
    && diff.missingDirectories.length === 0
    && diff.missingPaths.length === 0
    && diff.staleExemptions.length === 0
  ) return;

  const message = ['docs/ARCHITECTURE.md is out of sync with the contributor map.'];
  if (diff.invalidPaths.length > 0) {
    message.push(
      'Invalid repository path expressions named by the architecture map:',
      ...diff.invalidPaths.map((path) => `  - ${path}`),
    );
  }
  if (diff.missingDirectories.length > 0) {
    message.push(
      'Documented source directories missing from the architecture map:',
      ...diff.missingDirectories.map((directory) => `  - ${directory}`),
    );
  }
  if (diff.missingPaths.length > 0) {
    message.push(
      'Repository paths named by the architecture map that do not exist:',
      ...diff.missingPaths.map((path) => `  - ${path}`),
    );
  }
  if (diff.staleExemptions.length > 0) {
    message.push(
      'Architecture-map directory exemptions absent from the docs/DIRECTORY_LAYOUT.md tree:',
      ...diff.staleExemptions.map((directory) => `  - ${directory}`),
    );
  }
  throw new Error(message.join('\n'));
}

export async function checkArchitectureMap(
  options: CheckArchitectureMapOptions = {},
): Promise<ArchitectureMapSummary> {
  const repositoryRoot = options.repositoryRoot ?? root;
  const architectureSource = options.architectureSource
    ?? await readFile(resolve(repositoryRoot, 'docs/ARCHITECTURE.md'), 'utf8');
  const documentedDirectories = options.documentedDirectories
    ?? documentedSourceDirectories(
      options.agentsSource ?? await readFile(resolve(repositoryRoot, 'docs/DIRECTORY_LAYOUT.md'), 'utf8'),
    );
  const directoryExemptions = options.directoryExemptions
    ?? ARCHITECTURE_DIRECTORY_EXEMPTIONS;
  const pathExists = options.pathExists
    ?? ((repositoryPath: string) => repositoryPathExists(repositoryRoot, repositoryPath));
  const diff = await architectureMapDiff(
    architectureSource,
    documentedDirectories,
    pathExists,
    directoryExemptions,
  );
  assertArchitectureMapDiff(options.completeness === false
    ? { ...diff, missingDirectories: [], staleExemptions: [] }
    : diff);

  return {
    documentedDirectoryCount: documentedDirectories.length,
    checkedDirectoryCount: documentedDirectories.filter(
      (directory) => !(directory in directoryExemptions),
    ).length,
    checkedPathCount: architecturePathReferences(architectureSource).length,
  };
}

export async function runArchitectureMapCli(
  write: (output: string) => void = (output) => process.stdout.write(`${output}\n`),
): Promise<number> {
  const summary = await checkArchitectureMap();
  write(
    `Architecture map check passed: ${summary.checkedDirectoryCount.toString()} source directories and ${summary.checkedPathCount.toString()} repository paths verified.`,
  );
  return 0;
}

export function isDirectArchitectureMapEntry(
  lifecycleEvent = process.env.npm_lifecycle_event,
  entryPath = process.argv[1],
  moduleUrl = import.meta.url,
  arguments_ = process.argv.slice(2),
  aggregateImport = Reflect.get(globalThis, AGGREGATE_IMPORT_MARKER) === true,
): boolean {
  const modulePath = fileURLToPath(moduleUrl);
  // `vite-node --script` and the npm alias expose an exact entrypoint. Raw
  // `npx vite-node file.ts` erases it, so accept the launcher only when the
  // aggregate checker has not marked this module as its dependency.
  return lifecycleEvent === 'docs:check:architecture'
    || Boolean(entryPath && resolve(entryPath) === modulePath)
    || arguments_.some((argument) => !argument.startsWith('-') && resolve(argument) === modulePath)
    || Boolean(
      !aggregateImport
      && (lifecycleEvent === undefined || lifecycleEvent === 'npx')
      && entryPath
      && /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entryPath),
    );
}

if (isDirectArchitectureMapEntry()) {
  void runArchitectureMapCli().then((code) => {
    process.exitCode = code;
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Architecture map check failed.');
    process.exitCode = 1;
  });
}
