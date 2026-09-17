import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const AGGREGATE_IMPORT_MARKER = Symbol.for('gimpshop.check-section-maps.aggregate-import');

export const SECTION_MAP_LINE_THRESHOLD = 1500;

const SECTION_MAP_HEADER =
  '// SECTION MAP (ADR 0068 — deliberately large; do not split for size)';
const SECTION_MAP_HEADER_DIAGNOSTIC = '// SECTION MAP (ADR 0068';
const SECTION_MAP_ENTRY_PATTERN = /^\s*\/\/\s+(\d+)\.\s+(.+?)\s+—(?:\s+.*)?$/u;
const SECTION_BANNER_PATTERN = /^\s*\/\/\s*──\s+(\d+)\.\s+(.+?)\s+─+\s*$/u;
const SECTION_MAP_TERMINATOR_PATTERN = /^\s*\/\/ Search for "── N\." to jump\./u;
const SECTION_MAP_READERS_PREFIX = 'Readers that parse this file as text:';
// A reader is named as a file (`Foo.test.tsx`, `../bar.test.ts`, `@/lib/x.test.ts`)
// or as a directory that ends in `/`; prose around the name is ignored. The
// lookahead lets a sentence-ending period follow a name without joining it.
const SECTION_MAP_READER_TOKEN_PATTERN = /(?:@\/|\.\.?\/)?[\w@./-]+(?:\.tsx?|\/)(?![\w/-]|\.\w)/gu;

interface SectionMapItem {
  number: number;
  title: string;
}

export interface SectionMapViolation {
  path: string;
  reason: string;
}

export interface SectionMapSummary {
  checkedFileCount: number;
  lineThreshold: number;
}

export interface CheckSectionMapsOptions {
  repositoryRoot?: string;
  lineThreshold?: number;
  sourceRoots?: readonly string[];
  readerBacklog?: ReadonlyMap<string, readonly string[]>;
}

/**
 * Reader names known to be stale, per declaring file. A row here is a debt,
 * not an exemption: the check goes red again the moment the name resolves or
 * disappears from the terminator, so the row must leave with the fix.
 */
export const SECTION_MAP_READER_BACKLOG: ReadonlyMap<string, readonly string[]> = new Map([
  [
    'src/ui/automation/agentRun/autopilot/regions/LocalRegionCleanupWorkspace.tsx',
    ['shared/qr1ExhaustiveDeps.behavior.test.ts'],
  ],
]);

function sourceLineCount(source: string): number {
  if (source.length === 0) return 0;
  const newlineCount = source.match(/\n/gu)?.length ?? 0;
  return newlineCount + (source.endsWith('\n') ? 0 : 1);
}

function isCheckedSourcePath(path: string): boolean {
  const segments = path.split('/');
  const basename = segments.at(-1) ?? '';
  return !segments.includes('__snapshots__')
    && /\.tsx?$/u.test(basename)
    && !basename.includes('.test.')
    && !/\.golden\.ts$/u.test(basename)
    && !/\.d\.ts$/u.test(basename);
}

async function checkedSourcePaths(
  repositoryRoot: string,
  sourceRoots: readonly string[],
): Promise<string[]> {
  const paths: string[] = [];

  async function visit(absoluteDirectory: string): Promise<void> {
    const entries = await readdir(absoluteDirectory, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = resolve(absoluteDirectory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__snapshots__') await visit(absolutePath);
        continue;
      }
      if (!entry.isFile()) continue;

      const repositoryPath = relative(repositoryRoot, absolutePath).replaceAll('\\', '/');
      if (isCheckedSourcePath(repositoryPath)) paths.push(repositoryPath);
    }
  }

  for (const sourceRoot of sourceRoots) await visit(resolve(repositoryRoot, sourceRoot));
  return paths.sort();
}

function numberedItems(
  lines: readonly string[],
  pattern: RegExp,
  startIndex = 0,
  endIndex = lines.length,
): SectionMapItem[] {
  const items: SectionMapItem[] = [];
  for (let index = startIndex; index < endIndex; index += 1) {
    const match = lines[index]?.match(pattern);
    if (!match) continue;
    items.push({
      number: Number.parseInt(match[1]!, 10),
      title: match[2]!.trim(),
    });
  }
  return items;
}

function itemLabel(item: SectionMapItem | undefined): string {
  return item ? `${item.number.toString()}. ${item.title}` : '(missing)';
}

/**
 * The reader names a SECTION MAP terminator declares, as written. `none` (or
 * a terminator with no path-shaped token) declares no readers.
 */
export function sectionMapReaderNames(source: string): string[] {
  const terminator = source
    .split(/\r?\n/u)
    .find((line) => SECTION_MAP_TERMINATOR_PATTERN.test(line));
  if (!terminator) return [];
  const prefixIndex = terminator.indexOf(SECTION_MAP_READERS_PREFIX);
  if (prefixIndex < 0) return [];
  const declaration = terminator.slice(prefixIndex + SECTION_MAP_READERS_PREFIX.length);
  return [...declaration.matchAll(SECTION_MAP_READER_TOKEN_PATTERN)].map((match) => match[0]);
}

async function pathKind(absolutePath: string): Promise<'file' | 'directory' | null> {
  try {
    const entry = await stat(absolutePath);
    if (entry.isDirectory()) return 'directory';
    return entry.isFile() ? 'file' : null;
  } catch {
    return null;
  }
}

/**
 * Reader names that resolve to nothing. A name resolves against the declaring
 * file's directory first, then the repository root; `@/` is the `src/` alias.
 * A name ending in `/` must be a directory, any other name a file.
 */
export async function missingSectionMapReaders(
  repositoryPath: string,
  source: string,
  repositoryRoot: string = root,
): Promise<string[]> {
  const missing: string[] = [];
  for (const name of sectionMapReaderNames(source)) {
    const expectedKind = name.endsWith('/') ? 'directory' : 'file';
    const candidates = name.startsWith('@/')
      ? [resolve(repositoryRoot, 'src', name.slice(2))]
      : [
        resolve(repositoryRoot, dirname(repositoryPath), name),
        resolve(repositoryRoot, name),
      ];
    let found = false;
    for (const candidate of candidates) {
      if ((await pathKind(candidate)) === expectedKind) {
        found = true;
        break;
      }
    }
    if (!found) missing.push(name);
  }
  return missing;
}

export function sectionMapReadersViolationReason(
  missing: readonly string[],
  backlog: readonly string[] = [],
): string | null {
  const unlisted = missing.filter((name) => !backlog.includes(name));
  const settled = backlog.filter((name) => !missing.includes(name));
  if (settled.length > 0) {
    return `SECTION MAP reader backlog is stale — remove the settled entries: ${settled.join(', ')}`;
  }
  if (unlisted.length === 0) return null;
  return `SECTION MAP names readers that do not exist: ${unlisted.join(', ')}`;
}

export function sectionMapViolationReason(source: string): string | null {
  const lines = source.split(/\r?\n/u);
  const headerIndex = lines.findIndex((line) => line.trim() === SECTION_MAP_HEADER);
  if (headerIndex < 0) return `missing literal ${SECTION_MAP_HEADER_DIAGNOSTIC} header`;

  const mapEndIndex = lines.findIndex(
    (line, index) => index > headerIndex && SECTION_MAP_TERMINATOR_PATTERN.test(line),
  );
  if (mapEndIndex < 0) return 'SECTION MAP is missing its Search for "── N." terminator';

  const mapItems = numberedItems(lines, SECTION_MAP_ENTRY_PATTERN, headerIndex + 1, mapEndIndex);
  if (mapItems.length === 0) return 'SECTION MAP has no numbered entries';

  const bannerItems = numberedItems(lines, SECTION_BANNER_PATTERN, mapEndIndex + 1);
  if (bannerItems.length !== mapItems.length) {
    return `SECTION MAP has ${mapItems.length.toString()} entries but ${bannerItems.length.toString()} banners`;
  }

  for (let index = 0; index < mapItems.length; index += 1) {
    const mapItem = mapItems[index];
    const bannerItem = bannerItems[index];
    if (mapItem?.number !== bannerItem?.number || mapItem?.title !== bannerItem?.title) {
      return `SECTION MAP entry ${itemLabel(mapItem)} does not match banner ${itemLabel(bannerItem)}`;
    }
  }

  return null;
}

export async function sectionMapViolations(
  options: CheckSectionMapsOptions = {},
): Promise<{ checkedFileCount: number; violations: SectionMapViolation[] }> {
  const repositoryRoot = options.repositoryRoot ?? root;
  const lineThreshold = options.lineThreshold ?? SECTION_MAP_LINE_THRESHOLD;
  const readerBacklog = options.readerBacklog ?? SECTION_MAP_READER_BACKLOG;
  const paths = await checkedSourcePaths(
    repositoryRoot,
    options.sourceRoots ?? ['src', 'scripts'],
  );
  const violations: SectionMapViolation[] = [];
  let checkedFileCount = 0;

  for (const path of paths) {
    const source = await readFile(resolve(repositoryRoot, path), 'utf8');
    if (sourceLineCount(source) < lineThreshold) continue;
    checkedFileCount += 1;
    const reason = sectionMapViolationReason(source)
      ?? sectionMapReadersViolationReason(
        await missingSectionMapReaders(path, source, repositoryRoot),
        readerBacklog.get(path),
      );
    if (reason) violations.push({ path, reason });
  }

  return { checkedFileCount, violations };
}

export function assertSectionMapViolations(violations: readonly SectionMapViolation[]): void {
  if (violations.length === 0) return;
  throw new Error([
    'Section map check failed.',
    ...violations.map(({ path, reason }) => `${path}: ${reason}`),
  ].join('\n'));
}

export async function checkSectionMaps(
  options: CheckSectionMapsOptions = {},
): Promise<SectionMapSummary> {
  const result = await sectionMapViolations(options);
  assertSectionMapViolations(result.violations);
  return {
    checkedFileCount: result.checkedFileCount,
    lineThreshold: options.lineThreshold ?? SECTION_MAP_LINE_THRESHOLD,
  };
}

export async function runSectionMapsCli(
  write: (output: string) => void = (output) => process.stdout.write(`${output}\n`),
): Promise<number> {
  const summary = await checkSectionMaps();
  write(
    `Section map check passed: ${summary.checkedFileCount.toString()} files at or above ${summary.lineThreshold.toLocaleString('en-US')} lines verified.`,
  );
  return 0;
}

export function isDirectSectionMapsEntry(
  lifecycleEvent = process.env.npm_lifecycle_event,
  entryPath = process.argv[1],
  moduleUrl = import.meta.url,
  arguments_ = process.argv.slice(2),
  aggregateImport = Reflect.get(globalThis, AGGREGATE_IMPORT_MARKER) === true,
): boolean {
  const modulePath = fileURLToPath(moduleUrl);
  return lifecycleEvent === 'docs:check:section-maps'
    || Boolean(entryPath && resolve(entryPath) === modulePath)
    || arguments_.some((argument) => !argument.startsWith('-') && resolve(argument) === modulePath)
    || Boolean(
      !aggregateImport
      && (lifecycleEvent === undefined || lifecycleEvent === 'npx')
      && entryPath
      && /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(entryPath),
    );
}

if (isDirectSectionMapsEntry()) {
  void runSectionMapsCli().then((code) => {
    process.exitCode = code;
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Section map check failed.');
    process.exitCode = 1;
  });
}
