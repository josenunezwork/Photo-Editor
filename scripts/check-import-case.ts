/**
 * `import-case:check` — every relative, `@/` and `/src/` import names its file in the exact case on disk.
 *
 * macOS resolves paths case-insensitively and Linux does not, so `import './Foo'` against `foo.ts`
 * passes every local check on the Mac and fails only on the Linux CI runner. This check resolves each
 * specifier the way the bundler and TypeScript do (as written, then with source extensions, then as a
 * directory index), walking each path segment against the real directory listing, and reports any
 * import that only resolves when case is ignored.
 *
 * An import that does not resolve at all is not reported here: the type-check and the build own that.
 * The scan never reads below `tests/fixtures/photos` or any held-out folder, neither as a source to scan
 * nor as a directory to list while resolving.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const ROOT = join(import.meta.dirname ?? __dirname, '..');
export const SCANNED_ROOTS = ['src', 'scripts', 'tests'] as const;
const SCANNED_EXTENSIONS = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/u;
const EXCLUDED_PREFIX = 'tests/fixtures/photos';
const HELD_OUT = /held-?out|hold-?out/iu;

/** Extensions tried after the specifier as written, in TypeScript's bundler-resolution order. */
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json'] as const;
/** A `.js`-family specifier may name its TypeScript source (`./foo.js` resolving to `foo.ts`). */
const JS_TO_TS: Readonly<Record<string, readonly string[]>> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

/**
 * Static imports, re-exports, side-effect imports, dynamic `import()`, `require()` and the Vitest
 * module-mock calls. Group 2 is the specifier.
 */
const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\b(?:require|vi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock))\s*\(\s*)(['"])([^'"\n]+)\1/gu;

export interface CaseViolation {
  file: string;
  line: number;
  specifier: string;
  /** The repository-relative path the import reaches when case is ignored, in its on-disk case. */
  actual: string;
}

/** Whether a repository-relative path may be read or listed by this check. */
export function isRefusedPath(relPath: string): boolean {
  const normal = relPath.split(sep).join('/');
  return normal === EXCLUDED_PREFIX || normal.startsWith(`${EXCLUDED_PREFIX}/`) || HELD_OUT.test(normal);
}

/** The repository-relative base path a specifier names, or null for a bare package specifier. */
export function specifierBase(root: string, file: string, specifier: string): string | null {
  const bare = specifier.replace(/[?#].*$/u, '');
  if (bare.startsWith('./') || bare.startsWith('../') || bare === '.' || bare === '..') {
    return relative(root, resolve(root, dirname(file), bare));
  }
  if (bare.startsWith('@/')) return relative(root, resolve(root, 'src', bare.slice(2)));
  if (bare.startsWith('/src/')) return relative(root, resolve(root, bare.slice(1)));
  return null;
}

/** The candidate files a base path may resolve to, in resolution order. */
export function resolutionCandidates(base: string): string[] {
  const candidates = [base];
  for (const [js, tsList] of Object.entries(JS_TO_TS)) {
    if (base.endsWith(js)) for (const ts of tsList) candidates.push(base.slice(0, -js.length) + ts);
  }
  for (const ext of SOURCE_EXTENSIONS) candidates.push(base + ext);
  for (const ext of SOURCE_EXTENSIONS) candidates.push(join(base, `index${ext}`));
  return candidates;
}

export class DiskCase {
  private readonly listings = new Map<string, ReadonlySet<string> | null>();
  private readonly folded = new Map<string, ReadonlyMap<string, string>>();
  private readonly lookups = new Map<string, ReturnType<DiskCase['resolveFile']>>();
  constructor(private readonly root: string) {}

  /** Exact entry names of a repository-relative directory, or null when it is absent or refused. */
  private list(dir: string): ReadonlySet<string> | null {
    const cached = this.listings.get(dir);
    if (cached !== undefined) return cached;
    let names = null as ReadonlySet<string> | null;
    if (!isRefusedPath(dir)) {
      try {
        names = new Set(readdirSync(join(this.root, dir)));
      } catch {
        names = null;
      }
    }
    this.listings.set(dir, names);
    if (names) this.folded.set(dir, new Map([...names].map(name => [name.toLowerCase(), name])));
    return names;
  }

  /**
   * How a repository-relative file exists on disk: `exact` when every segment matches, `folded` with
   * the on-disk spelling when it exists only ignoring case, `absent` otherwise (a directory, or refused).
   */
  lookup(relPath: string): ReturnType<DiskCase['resolveFile']> {
    let found = this.lookups.get(relPath);
    if (found === undefined) {
      found = this.resolveFile(relPath);
      this.lookups.set(relPath, found);
    }
    return found;
  }

  private resolveFile(relPath: string): { kind: 'exact' } | { kind: 'folded'; actual: string } | { kind: 'absent' } {
    if (relPath === '' || relPath.startsWith('..') || isRefusedPath(relPath)) return { kind: 'absent' };
    const segments = relPath.split(sep);
    const actual: string[] = [];
    let exact = true;
    for (const segment of segments) {
      const dir = actual.join(sep);
      const names = this.list(dir);
      if (!names) return { kind: 'absent' };
      if (names.has(segment)) {
        actual.push(segment);
        continue;
      }
      const match = this.folded.get(dir)?.get(segment.toLowerCase());
      if (match === undefined) return { kind: 'absent' };
      exact = false;
      actual.push(match);
    }
    // A directory is never a module: `./lib/brushes` must go on to `brushes/index.ts`.
    if (!statSync(join(this.root, ...actual), { throwIfNoEntry: false })?.isFile()) return { kind: 'absent' };
    if (exact) return { kind: 'exact' };
    return { kind: 'folded', actual: actual.join('/') };
  }
}

/** Every import-case violation in the given repository-relative files. */
export function findImportCaseViolations(
  root: string,
  files: readonly string[],
  readSource: (file: string) => string = file => readFileSync(join(root, file), 'utf8'),
): { violations: CaseViolation[]; checked: number } {
  const disk = new DiskCase(root);
  const violations: CaseViolation[] = [];
  let checked = 0;
  for (const file of files) {
    if (isRefusedPath(file)) continue;
    const source = readSource(file);
    for (const match of source.matchAll(IMPORT_SPECIFIER)) {
      const specifier = match[2]!;
      const base = specifierBase(root, file, specifier);
      if (base === null) continue;
      checked += 1;
      let folded = null as string | null;
      for (const candidate of resolutionCandidates(base)) {
        const found = disk.lookup(candidate);
        if (found.kind === 'exact') {
          folded = null;
          break;
        }
        if (found.kind === 'folded' && folded === null) folded = found.actual;
      }
      if (folded === null) continue;
      const line = source.slice(0, match.index).split('\n').length;
      violations.push({ file: file.split(sep).join('/'), line, specifier, actual: folded });
    }
  }
  return { violations, checked };
}

/** The tracked source files under the scanned roots, never listing the photo fixtures. */
export function readScannedFiles(root = ROOT): string[] {
  const out = execFileSync(
    'git',
    ['ls-files', '-z', '--', ...SCANNED_ROOTS, `:(exclude)${EXCLUDED_PREFIX}`],
    { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  return out.split('\0').filter(file => SCANNED_EXTENSIONS.test(file) && !isRefusedPath(file));
}

function run(): void {
  const started = performance.now();
  const files = readScannedFiles();
  const { violations, checked } = findImportCaseViolations(ROOT, files);
  const ms = Math.round(performance.now() - started).toString();
  if (violations.length > 0) {
    console.error(`check-import-case: ${violations.length.toString()} import(s) differ in case from the file on disk\n`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line.toString()}  '${v.specifier}'  on disk: ${v.actual}`);
    }
    console.error('\nLinux resolves paths case-sensitively: fix the specifier to match the on-disk spelling.');
    process.exit(1);
  }
  console.log(
    `check-import-case: clean (${checked.toString()} relative imports in ${files.length.toString()} files under `
    + `${SCANNED_ROOTS.join('/, ')}/, ${ms} ms)`,
  );
}

// CLI entrypoint (vite-node scripts/check-import-case.ts). Vitest imports the pure pieces instead.
if (!process.env.VITEST) run();
