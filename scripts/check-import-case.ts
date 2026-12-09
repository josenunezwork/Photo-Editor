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
import { dirname, join, posix, relative, resolve, sep } from 'node:path';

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

/**
 * The words that introduce a module specifier: `from` (imports and re-exports), `import` (side-effect
 * and dynamic), `require(...)` and the Vitest module-mock calls, which may carry type arguments.
 * Matched against masked source, so a word inside a comment or a string never counts.
 */
const SPECIFIER_KEYWORD = /(?<![\w$.])(?:from|import|require|vi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock))(?![\w$])/gu;
/**
 * Characters after which a `/` starts a regular expression. Deliberately short: when unsure the slash is
 * a division, because a misread regex masks real imports while a misread division only risks a false
 * report. `<` is left out (a JSX closing tag `</p>`); `>` counts only as an arrow `=>`; `!` counts only
 * when it is not a non-null assertion (`x! / 2`).
 */
const REGEX_AFTER = new Set('(,=:[&|?{};+-*%~^'.split(''));
const REGEX_AFTER_WORD = /(?<![\w$.])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/u;
const NON_NULL_OPERAND = /[\w$)\]]$/u;

/** Whether a `/` after the given already-emitted text opens a regular expression. */
function slashOpensRegex(before: string): boolean {
  const prev = before.slice(-1);
  if (prev === '') return true;
  if (prev === '!') {
    const operand = before.slice(0, -1).replace(/!+$/u, '').trimEnd();
    return !NON_NULL_OPERAND.test(operand) || REGEX_AFTER_WORD.test(operand);
  }
  if (prev === '>') return before.endsWith('=>');
  return REGEX_AFTER.has(prev) || REGEX_AFTER_WORD.test(before);
}
/** Stands in for string, template and regular-expression content in masked source. */
const FILL = '\u0001';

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

/**
 * The source with comments blanked and string, template and regular-expression contents replaced by
 * filler, at the same length and with every newline kept, so an offset into it is an offset into the
 * source. Quotes stay, so a specifier is found in the masked text and read from the source. A string
 * or regular expression never runs past its line: a misread (JSX text with an apostrophe) costs a line.
 */
export function maskSource(source: string): string {
  const out: string[] = [];
  const blank = (text: string, fill: string) => text.replace(/[^\n]/gu, fill);
  const templateDepth: number[] = [];
  let braces = 0;
  let i = 0;
  let code = 0;
  const flush = (to: number) => {
    if (to > code) out.push(source.slice(code, to));
  };
  const skipTemplate = (from: number): number => {
    // Scans template text from `from`; returns the index after the closing backtick or at a `${`.
    let j = from;
    while (j < source.length) {
      const c = source[j];
      if (c === '\\') j += 2;
      else if (c === '`') return j + 1;
      else if (c === '$' && source[j + 1] === '{') return j;
      else j += 1;
    }
    return j;
  };
  const template = (from: number) => {
    const end = skipTemplate(from);
    const closed = source[end - 1] === '`' && end > from;
    out.push(blank(source.slice(from, closed ? end - 1 : end), FILL));
    if (closed) out.push('`');
    else if (end < source.length) {
      out.push('${');
      templateDepth.push(braces);
      braces += 1;
      i = end + 2;
      code = i;
      return;
    }
    i = end;
    code = i;
  };
  // The last dozen non-space characters already emitted, read back from the tail pieces only.
  const tail = (): string => {
    let text = '';
    for (let k = out.length - 1; k >= 0 && text.trim().length < 12; k -= 1) text = out[k]!.slice(-40) + text;
    return text.trimEnd();
  };
  while (i < source.length) {
    const c = source[i]!;
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      flush(i);
      const end = source.indexOf('\n', i);
      const stop = end < 0 ? source.length : end;
      out.push(blank(source.slice(i, stop), ' '));
      i = stop;
      code = i;
    } else if (c === '/' && next === '*') {
      flush(i);
      const end = source.indexOf('*/', i + 2);
      const stop = end < 0 ? source.length : end + 2;
      out.push(blank(source.slice(i, stop), ' '));
      i = stop;
      code = i;
    } else if (c === '\'' || c === '"') {
      flush(i);
      let j = i + 1;
      while (j < source.length && source[j] !== c && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
      const closed = source[j] === c;
      out.push(c, blank(source.slice(i + 1, Math.min(j, source.length)), FILL));
      if (closed) out.push(c);
      i = closed ? j + 1 : j;
      code = i;
    } else if (c === '`') {
      flush(i);
      out.push('`');
      template(i + 1);
    } else if (c === '/') {
      flush(i);
      const before = tail();
      if (slashOpensRegex(before)) {
        let j = i + 1;
        let inClass = false;
        while (j < source.length && source[j] !== '\n') {
          const r = source[j];
          if (r === '\\') j += 2;
          else if (r === '[') { inClass = true; j += 1; }
          else if (r === ']') { inClass = false; j += 1; }
          else if (r === '/' && !inClass) break;
          else j += 1;
        }
        const closed = source[j] === '/';
        out.push('/', blank(source.slice(i + 1, Math.min(j, source.length)), FILL));
        if (closed) out.push('/');
        i = closed ? j + 1 : j;
      } else {
        out.push('/');
        i += 1;
      }
      code = i;
    } else if (c === '{') {
      braces += 1;
      i += 1;
    } else if (c === '}') {
      braces -= 1;
      if (templateDepth.length > 0 && braces === templateDepth[templateDepth.length - 1]) {
        templateDepth.pop();
        flush(i);
        out.push('}');
        template(i + 1);
      } else i += 1;
    } else i += 1;
  }
  flush(source.length);
  return out.join('');
}

/** Every module specifier in a source file, with its offset, ignoring comments and string contents. */
export function importSpecifiers(source: string): Array<{ index: number; specifier: string }> {
  const masked = maskSource(source);
  const found: Array<{ index: number; specifier: string }> = [];
  const skipSpace = (from: number) => {
    let j = from;
    while (j < masked.length && /\s/u.test(masked[j]!)) j += 1;
    return j;
  };
  for (const match of masked.matchAll(SPECIFIER_KEYWORD)) {
    const word = match[0];
    let j = skipSpace(match.index + word.length);
    if (word !== 'from' && word !== 'import') {
      if (masked[j] === '<') {
        // Type arguments: skip to the matching `>`; an arrow's `=>` is not a closing bracket.
        let depth = 0;
        for (; j < masked.length; j += 1) {
          if (masked[j] === '<') depth += 1;
          else if (masked[j] === '>' && masked[j - 1] !== '=') depth -= 1;
          if (depth === 0) break;
        }
        j = skipSpace(j + 1);
      }
      if (masked[j] !== '(') continue;
      j = skipSpace(j + 1);
    } else if (word === 'import' && masked[j] === '(') {
      j = skipSpace(j + 1);
    }
    const quote = masked[j];
    if (quote !== '\'' && quote !== '"') continue;
    const close = masked.indexOf(quote, j + 1);
    if (close < 0) continue;
    const specifier = source.slice(j + 1, close);
    if (specifier.includes('\n')) continue;
    found.push({ index: match.index, specifier });
  }
  return found;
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
): { violations: CaseViolation[]; checked: number } {
  const disk = new DiskCase(root);
  const violations: CaseViolation[] = [];
  let checked = 0;
  for (const file of files) {
    if (isRefusedPath(file)) continue;
    const source = readSource(file);
    for (const { index, specifier } of importSpecifiers(source)) {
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
  return { violations, checked };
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
