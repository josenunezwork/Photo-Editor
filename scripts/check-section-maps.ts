import { readFile, readdir } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const AGGREGATE_IMPORT_MARKER = Symbol.for('gimpshop.check-section-maps.aggregate-import');

export const SECTION_MAP_LINE_THRESHOLD = 1500;

const SECTION_MAP_HEADER =
  '// SECTION MAP (ADR 0068 — deliberately large; do not split for size)';
const SECTION_MAP_HEADER_DIAGNOSTIC = '// SECTION MAP (ADR 0068';
const SECTION_MAP_ENTRY_PATTERN = /^\s*\/\/\s+(\d+)\.\s+(.+?)\s+—(?:\s+.*)?$/u;
const SECTION_BANNER_PATTERN = /^\s*\/\/\s*──\s+(\d+)\.\s+(.+?)\s+─+\s*$/u;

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
}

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

export function sectionMapViolationReason(source: string): string | null {
  const lines = source.split(/\r?\n/u);
  const headerIndex = lines.findIndex((line) => line.trim() === SECTION_MAP_HEADER);
  if (headerIndex < 0) return `missing literal ${SECTION_MAP_HEADER_DIAGNOSTIC} header`;

  const mapEndIndex = lines.findIndex(
    (line, index) => index > headerIndex && /^\s*\/\/ Search for "── N\." to jump\./u.test(line),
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
    const reason = sectionMapViolationReason(source);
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
