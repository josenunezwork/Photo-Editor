/**
 * `import-case:check` — every relative, `@/` and `/src/` import names its file in the exact case on disk.
 *
 * macOS resolves paths case-insensitively and Linux does not, so `import './Foo'` against `foo.ts`
 * passes every local check on the Mac and fails only on the Linux CI runner. This check resolves each
 * specifier the way the bundler and TypeScript do (as written, then with source extensions, then as a
 * directory index), walking each path segment against the real directory listing, and reports any
 * import that only resolves when case is ignored. Specifiers come from the TypeScript parser's syntax
 * tree, so comments and strings never count, and a file that does not parse fails the check.
 *
 * An import that does not resolve at all is not reported here: the type-check and the build own that.
 * The scan never reads below `tests/fixtures/photos` or any held-out folder, neither as a source to scan
 * nor as a directory to list while resolving.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';

import ts from 'typescript';

const ROOT = join(import.meta.dirname ?? __dirname, '..');
export const SCANNED_ROOTS = ['src', 'scripts', 'tests'] as const;
const SCANNED_EXTENSIONS = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/u;
const EXCLUDED_PREFIX = 'tests/fixtures/photos';
const HELD_OUT = /held-?out|hold-?out/iu;

/** Extensions tried after the specifier as written, in TypeScript's bundler-resolution order. */
const SOURCE_EXTENSIONS = [
  '.ts', '.tsx', '.d.ts', '.mts', '.d.mts', '.cts', '.d.cts', '.js', '.jsx', '.mjs', '.cjs', '.json',
] as const;
/** A `.js`-family specifier may name its TypeScript source or declaration (`./foo.js` resolving to `foo.ts`). */
const JS_TO_TS: Readonly<Record<string, readonly string[]>> = {
  '.js': ['.ts', '.tsx', '.d.ts'],
  '.jsx': ['.tsx', '.d.ts'],
  '.mjs': ['.mts', '.d.mts'],
  '.cjs': ['.cts', '.d.cts'],
};

export interface CaseViolation {
  file: string;
  line: number;
  specifier: string;
  /** The repository-relative path the import reaches when case is ignored, in its on-disk case. */
  actual: string;
}

/** Whether a repository-relative path may be read or listed by this check, in any case and spelling. */
export function isRefusedPath(relPath: string): boolean {
  const normal = posix.normalize(relPath.split(sep).join('/').replace(/\\/gu, '/')).replace(/^(?:\.\/)+/u, '').toLowerCase();
  return normal === EXCLUDED_PREFIX || normal.startsWith(`${EXCLUDED_PREFIX}/`) || HELD_OUT.test(normal);
}

const MOCK_CALLS = new Set(['mock', 'doMock', 'unmock', 'doUnmock', 'importActual', 'importMock']);

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/u.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/** Whether a call's callee is `require` or one of Vitest's module-mock calls (`vi.mock`, ...). */
function isModuleCall(callee: ts.Expression): boolean {
  if (ts.isIdentifier(callee)) return callee.text === 'require';
  return ts.isPropertyAccessExpression(callee)
    && ts.isIdentifier(callee.expression) && callee.expression.text === 'vi'
    && MOCK_CALLS.has(callee.name.text);
}

/**
 * Every string-literal module specifier in a source file, read from the TypeScript syntax tree:
 * import and export declarations, `import x = require()`, `import()`, `typeof import()` types, and
 * `require` / `vi.mock`-family calls with or without type arguments. Comments, strings and template
 * text are never specifiers by construction. `error` is set when the parser reports a syntax error:
 * the caller fails closed on it rather than trusting a partial tree.
 */
export function importSpecifiers(
  source: string,
  file = 'source.ts',
): { specifiers: Array<{ index: number; specifier: string }>; error: string | null } {
  // JSDoc is not parsed: `@type {import('x')}` is not a runtime import.
  const options = { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone };
  const sf = ts.createSourceFile(file, source, options, false, scriptKind(file));
  const specifiers: Array<{ index: number; specifier: string }> = [];
  const take = (node: ts.Node | undefined) => {
    if (node && ts.isStringLiteralLike(node)) specifiers.push({ index: node.getStart(sf), specifier: node.text });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) take(node.moduleSpecifier);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      take(node.moduleReference.expression);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) take(node.argument.literal);
    else if (ts.isCallExpression(node)
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || isModuleCall(node.expression))) {
      take(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  // parseDiagnostics is internal API but stable for years; it is the parser's own syntax-error list.
  const diagnostics = (sf as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  const first = diagnostics[0];
  const error = first === undefined ? null : `${ts.flattenDiagnosticMessageText(first.messageText, ' ')} `
    + `(line ${(sf.getLineAndCharacterOfPosition(first.start ?? 0).line + 1).toString()})`;
  return { specifiers, error };
}

/**
 * The repository-relative base path a specifier names, or null for a bare package specifier.
 * `directory` is set when the specifier can only name a folder (a trailing `/`, `.` or `..`), which
 * `path.resolve` would otherwise hide.
 */
export function specifierBase(root: string, file: string, specifier: string): { base: string; directory: boolean } | null {
  const bare = specifier.replace(/[?#].*$/u, '');
  const directory = bare.endsWith('/') || /(?:^|\/)\.\.?$/u.test(bare);
  if (bare.startsWith('./') || bare.startsWith('../') || bare === '.' || bare === '..') {
    return { base: relative(root, resolve(root, dirname(file), bare)), directory };
  }
  if (bare.startsWith('@/')) return { base: relative(root, resolve(root, 'src', bare.slice(2))), directory };
  if (bare.startsWith('/src/')) return { base: relative(root, resolve(root, bare.slice(1))), directory };
  return null;
}

/** The candidate files a base path may resolve to, in resolution order. */
export function resolutionCandidates(base: string, directory = false): string[] {
  const candidates: string[] = [];
  if (directory) {
    for (const ext of SOURCE_EXTENSIONS) candidates.push(join(base, `index${ext}`));
    return candidates;
  }
  // TypeScript substitutes a `.js`-family extension before it tries the file as written.
  for (const [js, tsList] of Object.entries(JS_TO_TS)) {
    if (base.endsWith(js)) for (const ts of tsList) candidates.push(base.slice(0, -js.length) + ts);
  }
  candidates.push(base);
  for (const ext of SOURCE_EXTENSIONS) candidates.push(base + ext);
  for (const ext of SOURCE_EXTENSIONS) candidates.push(join(base, `index${ext}`));
  return candidates;
}

export type DiskLookup = { kind: 'exact' } | { kind: 'folded'; actual: string } | { kind: 'absent' };

export class DiskCase {
  private readonly listings = new Map<string, ReadonlySet<string> | null>();
  private readonly folded = new Map<string, ReadonlyMap<string, string>>();
  private readonly lookups = new Map<string, DiskLookup>();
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
  lookup(relPath: string): DiskLookup {
    let found = this.lookups.get(relPath);
    if (found === undefined) {
      found = this.resolveFile(relPath);
      this.lookups.set(relPath, found);
    }
    return found;
  }

  private resolveFile(relPath: string): DiskLookup {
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
): { violations: CaseViolation[]; checked: number; unparsed: Array<{ file: string; error: string }> } {
  const disk = new DiskCase(root);
  const violations: CaseViolation[] = [];
  const unparsed: Array<{ file: string; error: string }> = [];
  let checked = 0;
  for (const file of files) {
    if (isRefusedPath(file)) continue;
    const source = readSource(file);
    const { specifiers, error } = importSpecifiers(source, file);
    if (error !== null) unparsed.push({ file: file.split(sep).join('/'), error });
    for (const { index, specifier } of specifiers) {
      const named = specifierBase(root, file, specifier);
      if (named === null) continue;
      checked += 1;
      // The first candidate that exists in any case is what macOS loads. If it exists only ignoring
      // case, Linux either fails or loads a different module further down the order.
      let folded = null as string | null;
      for (const candidate of resolutionCandidates(named.base, named.directory)) {
        const found = disk.lookup(candidate);
        if (found.kind === 'absent') continue;
        if (found.kind === 'folded') folded = found.actual;
        break;
      }
      if (folded === null) continue;
      const line = source.slice(0, index).split('\n').length;
      violations.push({ file: file.split(sep).join('/'), line, specifier, actual: folded });
    }
  }
  return { violations, checked, unparsed };
}

/** The tracked source files under the scanned roots, never listing the photo fixtures. */
export function readScannedFiles(root = ROOT): string[] {
  const out = execFileSync(
    'git',
    ['ls-files', '-z', '--', ...SCANNED_ROOTS, `:(exclude,icase)${EXCLUDED_PREFIX}`],
    { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  return out.split('\0').filter(file => SCANNED_EXTENSIONS.test(file) && !isRefusedPath(file));
}

function run(): void {
  const started = performance.now();
  const files = readScannedFiles();
  const { violations, checked, unparsed } = findImportCaseViolations(ROOT, files);
  const ms = Math.round(performance.now() - started).toString();
  if (unparsed.length > 0) {
    // Fail closed: a file the parser cannot read may hide imports, so it is never passed unchecked.
    console.error(`check-import-case: ${unparsed.length.toString()} file(s) did not parse\n`);
    for (const u of unparsed) console.error(`  ${u.file}: ${u.error}`);
  }
  if (violations.length > 0) {
    console.error(`check-import-case: ${violations.length.toString()} import(s) differ in case from the file on disk\n`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line.toString()}  '${v.specifier}'  on disk: ${v.actual}`);
    }
    console.error('\nLinux resolves paths case-sensitively: fix the specifier to match the on-disk spelling.');
  }
  if (violations.length > 0 || unparsed.length > 0) process.exit(1);
  console.log(
    `check-import-case: clean (${checked.toString()} relative imports in ${files.length.toString()} files under `
    + `${SCANNED_ROOTS.join('/, ')}/, ${ms} ms)`,
  );
}

// CLI entrypoint (vite-node scripts/check-import-case.ts). Vitest imports the pure pieces instead.
if (!process.env.VITEST) run();
