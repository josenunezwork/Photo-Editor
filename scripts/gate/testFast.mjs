#!/usr/bin/env node
// @ts-check
// Bounded static test selector for `npm run test:fast` (`verify:quick`).
// Replaces `vitest run --changed`, which follows source dynamic `import()` edges through
// store/image hubs and selects ~2,800 tests including photo-walking suites.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isInfrastructure } from '../gate.mjs';
import { matchingContractTests } from './contractLinks.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';

export const HUB_DIRECT_LIMIT = 40;
export const NON_HUB_IMPORTER_LIMIT = 20;
export const HOP2_PER_PARENT_LIMIT = 20;
export const TOTAL_TEST_LIMIT = 60;

const SCAN_ROOTS = ['src', 'scripts', 'tests/unit'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-agentic', '.tmp', 'fixtures', 'photos']);
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const TEST_RELEVANT_CHANGE = /\.(?:[cm]?[jt]sx?|json|css|scss|html|glsl|vert|frag|wgsl|py|sh|wasm|onnx|txt|csv|svg)$/;
const EXPLICIT_EXT = /\.(?:[cm]?[jt]sx?|json|css|scss|html|glsl|vert|frag|wgsl|py|sh|wasm|onnx|tflite|txt|csv|svg)$/;
/** Heavy tests (`*.heavy.test.*`) run only through `npm run test:heavy`. */
const VITEST_TEST_FILE = /^(?!.*\.heavy\.test\.)(?:src\/.*\.test\.tsx?|(?:scripts|tests\/unit)\/.*\.test\.ts)$/;
const EXTENSIONS = [
  '.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.json',
  '/index.ts', '/index.tsx', '/index.mts', '/index.mjs', '/index.js',
];
const FALLBACK_BASE_REFS = ['origin/main', 'main'];

const PHOTO_WALKING_BASENAMES = new Set([
  'projectMethodShare.test.ts',
  'methodLocalCapabilityParity.test.ts',
  'methodLocalRunner.test.ts',
  'capability-author.test.ts',
]);
const PHOTO_CATALOGUE_BASENAME = /^methodLocalMarginText\.catalogue-[^/]+\.test\.ts$/;

/** Normalize path separators to POSIX `/` and strip leading `./`. @param {string} value */
export function normalizePath(value) {
  return value.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** Paths that must never be walked or selected (photo fixtures, `.tmp/`, heldout/holdout). @param {string} file */
export function isForbiddenPath(file) {
  const normalized = normalizePath(file);
  return /^tests\/fixtures\/photos(?:\/|$)/i.test(normalized)
    || /^\.tmp(?:\/|$)/i.test(normalized)
    || /(?:^|\/)[^/]*held?out[^/]*(?:\/|$)/i.test(normalized);
}

/**
 * Changes whose reach a static import graph cannot see: global test set-up (and what it imports), the Vitest and Vite
 * configs, the test runner, package manifests and tsconfig files. The gate treats these as shared test infrastructure;
 * so does `test:fast`, which then fails closed and runs every unit test (photo-walking suites still excluded). The gate's
 * own scripts keep their selected tests, so editing this selector does not pull in the whole corpus.
 * @param {string} file
 */
export function forcesFullRun(file) {
  const normalized = normalizePath(file);
  return isInfrastructure(normalized) && !/^scripts\/(?:gate|refresh-pins)(?:[.-]|\/)/.test(normalized);
}

/** @param {string} file */
export function isVitestTestFile(file) {
  return VITEST_TEST_FILE.test(normalizePath(file));
}

/** Suites that walk local shop-photo folders and are excluded by default. @param {string} file */
export function isPhotoWalkingTest(file) {
  const normalized = normalizePath(file);
  if (isForbiddenPath(normalized)) return true;
  const base = basename(normalized);
  return PHOTO_WALKING_BASENAMES.has(base) || PHOTO_CATALOGUE_BASENAME.test(base);
}

/**
 * Resolve a local specifier (`@/`, `/src/`, `./`, `../`) to repository-relative candidate paths.
 * Keeps absent extension candidates so a deleted source file still matches its importers.
 * @param {string} fromFile @param {string} specifier @param {string} root
 * @returns {string[]}
 */
function resolveLocalCandidates(fromFile, specifier, root) {
  const clean = specifier.split(/[?#]/)[0];
  if (!clean) return [];
  const raw = clean.startsWith('@/') ? `src/${clean.slice(2)}`
    : clean.startsWith('/src/') ? clean.slice(1)
      : clean.startsWith('.') ? normalizePath(relative(root, resolve(root, dirname(fromFile), clean)))
        : '';
  if (!raw || raw.startsWith('..') || raw.startsWith('/') || isForbiddenPath(raw)) return [];
  const candidates = new Set([raw]);
  if (EXPLICIT_EXT.test(raw)) {
    if (/\.[cm]?js$/.test(raw)) {
      const stem = raw.replace(/\.([cm]?)js$/, '');
      candidates.add(`${stem}.ts`);
      candidates.add(`${stem}.tsx`);
      candidates.add(`${stem}.mts`);
    }
  } else {
    for (const ext of EXTENSIONS) candidates.add(raw + ext);
  }
  return [...candidates];
}

/**
 * Resolve a `new URL('...', import.meta.url)` literal relative to `fromFile`.
 * Ignores scheme URLs, root-relative paths, directory references (`.`, `..`, trailing `/`), and `node_modules/`.
 * @param {string} fromFile @param {string} specifier @param {string} root
 * @returns {string[]}
 */
function resolveUrlLiteralCandidates(fromFile, specifier, root) {
  const clean = specifier.split(/[?#]/)[0];
  if (!clean) return [];
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(clean) || clean.startsWith('/') || clean.endsWith('/')) return [];
  if (/^\.{1,2}(?:\/\.{1,2})*$/.test(clean)) return [];
  const rel = normalizePath(relative(root, resolve(root, dirname(fromFile), clean)));
  if (!rel || rel.startsWith('..') || rel.startsWith('/') || rel.startsWith('node_modules/') || isForbiddenPath(rel)) return [];
  const candidates = new Set([rel]);
  if (/\.[cm]?js$/.test(rel)) {
    const stem = rel.replace(/\.([cm]?)js$/, '');
    candidates.add(`${stem}.ts`);
    candidates.add(`${stem}.tsx`);
    candidates.add(`${stem}.mts`);
  }
  return [...candidates];
}

/** Strip inline `//` comments inside a multi-line `{ ... }` clause. @param {string} body */
function stripInlineComments(body) {
  return body.replace(/\/\/[^\n]*/g, '');
}

/** True when every named import/export binding inside `{ ... }` is prefixed with `type `. @param {string} clause */
function isAllTypeNamedClause(clause) {
  const trimmed = clause.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
  const body = stripInlineComments(trimmed.slice(1, -1)).trim();
  if (!body) return true;
  const parts = body.split(',').map(part => part.trim()).filter(Boolean);
  return parts.length > 0 && parts.every(part => /^type\s+/.test(part));
}

/**
 * Parse a static value `import <clause> from '...'` clause into the external symbol names imported from the target.
 * Skips inline `type` bindings and marks namespace `* as` imports as wildcard.
 * @param {string} clause
 * @returns {{ wildcard: boolean, names: Set<string> }}
 */
function parseImportClauseBindings(clause) {
  /** @type {Set<string>} */
  const names = new Set();
  let wildcard = false;
  const cleaned = stripInlineComments(clause).trim();
  if (!cleaned) return { wildcard, names };

  const braceStart = cleaned.indexOf('{');
  const braceEnd = braceStart >= 0 ? cleaned.lastIndexOf('}') : -1;
  const head = (braceStart >= 0 ? cleaned.slice(0, braceStart) : cleaned).trim();

  if (head) {
    if (/\*\s*as\s+[A-Za-z_$][\w$]*/.test(head)) wildcard = true;
    const defaultPart = head.split(',')[0]?.trim() ?? '';
    if (/^[A-Za-z_$][\w$]*$/.test(defaultPart)) names.add('default');
  }

  if (braceStart >= 0 && braceEnd > braceStart) {
    const body = cleaned.slice(braceStart + 1, braceEnd);
    for (const rawPart of body.split(',')) {
      const part = rawPart.trim();
      if (!part || /^type\s+/.test(part)) continue;
      const match = /^['"]?([A-Za-z_$][\w$]*)['"]?(?:\s+as\s+['"]?[A-Za-z_$][\w$]*['"]?)?$/.exec(part);
      if (match) names.add(match[1]);
    }
  }

  return { wildcard, names };
}

/**
 * Parse a static value `export <clause> from '...'` re-export clause.
 * Each entry maps the source symbol (`local`, or `'*'` for `export * as ns`) to the re-exported name (`exported`).
 * @param {string} clause
 * @returns {{ wildcard: boolean, entries: { local: string, exported: string }[] }}
 */
function parseReexportClauseBindings(clause) {
  /** @type {{ local: string, exported: string }[]} */
  const entries = [];
  const cleaned = stripInlineComments(clause).trim();
  if (cleaned === '*') return { wildcard: true, entries };
  const nsMatch = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(cleaned);
  if (nsMatch) return { wildcard: false, entries: [{ local: '*', exported: nsMatch[1] }] };

  const braceStart = cleaned.indexOf('{');
  const braceEnd = braceStart >= 0 ? cleaned.lastIndexOf('}') : -1;
  if (braceStart >= 0 && braceEnd > braceStart) {
    const body = cleaned.slice(braceStart + 1, braceEnd);
    for (const rawPart of body.split(',')) {
      const part = rawPart.trim();
      if (!part || /^type\s+/.test(part)) continue;
      const match = /^['"]?([A-Za-z_$][\w$]*)['"]?(?:\s+as\s+['"]?([A-Za-z_$][\w$]*)['"]?)?$/.exec(part);
      if (match) entries.push({ local: match[1], exported: match[2] ?? match[1] });
    }
  }
  return { wildcard: false, entries };
}

/** Strip block comments and full-line comments without disturbing URLs inside string literals. @param {string} source */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

/**
 * Extract top-level value symbol names exported by a module (used when a barrel uses `export * from`).
 * Omits `export type` / `export interface`; flags `hasStarReexport` if the module itself contains `export * from`.
 * @param {string} source
 * @returns {{ names: Set<string>, hasStarReexport: boolean }}
 */
export function extractExportedSymbols(source) {
  const cleaned = stripComments(source);
  /** @type {Set<string>} */
  const names = new Set();
  let hasStarReexport = false;

  for (const match of cleaned.matchAll(/^[ \t]*export[ \t]+(?:declare[ \t]+)?(?:async[ \t]+)?function\*?[ \t]+([A-Za-z_$][\w$]*)/gm)) {
    names.add(match[1]);
  }
  for (const match of cleaned.matchAll(/^[ \t]*export[ \t]+(?:declare[ \t]+)?(?:abstract[ \t]+)?class[ \t]+([A-Za-z_$][\w$]*)/gm)) {
    names.add(match[1]);
  }
  for (const match of cleaned.matchAll(/^[ \t]*export[ \t]+(?:declare[ \t]+)?(?:const[ \t]+)?enum[ \t]+([A-Za-z_$][\w$]*)/gm)) {
    names.add(match[1]);
  }
  for (const match of cleaned.matchAll(/^[ \t]*export[ \t]+(?:declare[ \t]+)?(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)/gm)) {
    names.add(match[1]);
  }
  for (const match of cleaned.matchAll(/^[ \t]*export[ \t]+(?:const|let|var)[ \t]*\{([^}]+)\}/gm)) {
    for (const rawPart of stripInlineComments(match[1]).split(',')) {
      const part = rawPart.trim().split('=')[0]?.trim() ?? '';
      if (!part) continue;
      const aliased = part.includes(':') ? part.split(':').pop()?.trim() ?? '' : part;
      if (/^[A-Za-z_$][\w$]*$/.test(aliased)) names.add(aliased);
    }
  }
  if (/^[ \t]*export[ \t]+default\b/m.test(cleaned)) {
    names.add('default');
  }
  for (const match of cleaned.matchAll(/^[ \t]*export[ \t]*\*[ \t]*as[ \t]+([A-Za-z_$][\w$]*)[ \t]+from\b/gm)) {
    names.add(match[1]);
  }
  if (/^[ \t]*export[ \t]*\*[ \t]+from\b/m.test(cleaned)) {
    hasStarReexport = true;
  }
  for (const match of cleaned.matchAll(/^[ \t]*export[ \t]*\{([^;()]*?)\}/gm)) {
    for (const rawPart of stripInlineComments(match[1]).split(',')) {
      const part = rawPart.trim();
      if (!part || /^type\s+/.test(part)) continue;
      const matchExport = /^['"]?([A-Za-z_$][\w$]*)['"]?(?:\s+as\s+['"]?([A-Za-z_$][\w$]*)['"]?)?$/.exec(part);
      if (matchExport) names.add(matchExport[2] ?? matchExport[1]);
    }
  }

  return { names, hasStarReexport };
}

/**
 * Extract dependency targets plus structured import/re-export binding metadata for barrel symbol matching.
 * @param {string} file @param {string} source @param {string} root @param {{ isTest?: boolean }} [options]
 */
function extractDetailedEdges(file, source, root, options = {}) {
  const normalizedFile = normalizePath(file);
  const isTest = options.isTest ?? isVitestTestFile(normalizedFile);
  const cleaned = stripComments(source);
  /** @type {Set<string>} */
  const targets = new Set();
  /** @type {Set<string>} */
  const directImports = new Set();
  /** @type {Map<string, { wildcard: boolean, names: Set<string> }>} */
  const importBindings = new Map();
  /** @type {Map<string, { wildcard: boolean, entries: { local: string, exported: string }[] }>} */
  const reexportBindings = new Map();

  const addLocal = (/** @type {string} */ specifier) => {
    const candidates = resolveLocalCandidates(normalizedFile, specifier, root);
    for (const candidate of candidates) targets.add(candidate);
    return candidates;
  };

  // Side-effect static imports: `import './setup'` or `import './index.css'`
  for (const match of cleaned.matchAll(/^[ \t]*import[ \t]+['"]((?:@\/|\.{1,2}\/|\/src\/)[^'"\s]+)['"]/gm)) {
    for (const candidate of addLocal(match[1])) directImports.add(candidate);
  }

  // Static value `import ... from '...'` and `export ... from '...'` (no `(` or `;` before `from`,
  // so dynamic `import('...')` never matches).
  for (const match of cleaned.matchAll(/^[ \t]*(import|export)(?:[ \t]+|(?=[{*]))([^;()]*?)\bfrom[ \t]+['"]((?:@\/|\.{1,2}\/|\/src\/)[^'"\s]+)['"]/gm)) {
    const kind = match[1];
    const clause = match[2].trim();
    if (/^type(?:\s|$|\{|\*)/.test(clause)) continue;
    if (isAllTypeNamedClause(clause)) continue;
    const candidates = addLocal(match[3]);
    if (kind === 'import') {
      const parsed = parseImportClauseBindings(clause);
      for (const candidate of candidates) {
        directImports.add(candidate);
        let entry = importBindings.get(candidate);
        if (!entry) { entry = { wildcard: false, names: new Set() }; importBindings.set(candidate, entry); }
        if (parsed.wildcard) entry.wildcard = true;
        for (const name of parsed.names) entry.names.add(name);
      }
    } else {
      const parsed = parseReexportClauseBindings(clause);
      for (const candidate of candidates) {
        let entry = reexportBindings.get(candidate);
        if (!entry) { entry = { wildcard: false, entries: [] }; reexportBindings.set(candidate, entry); }
        if (parsed.wildcard) entry.wildcard = true;
        for (const pair of parsed.entries) entry.entries.push(pair);
      }
    }
  }

  // Worker, stylesheet, and asset URL literals: `new URL('./foo.worker.ts', import.meta.url)`
  for (const match of cleaned.matchAll(/\bnew\s+URL\s*\(\s*['"`]([^'"`\s$]+)['"`]\s*,\s*import\.meta\.url\s*,?\s*\)/g)) {
    for (const candidate of resolveUrlLiteralCandidates(normalizedFile, match[1], root)) {
      targets.add(candidate);
      directImports.add(candidate);
    }
  }

  if (!isTest) return { targets, directImports, importBindings, reexportBindings };

  // Test-side dynamic `import('...')`
  for (const match of cleaned.matchAll(/\bimport\s*\(\s*['"`]((?:@\/|\.{1,2}\/|\/src\/)[^'"`\s$]+)['"`]\s*\)/g)) {
    addLocal(match[1]);
  }

  // Test-side Vitest module mocks / actuals
  for (const match of cleaned.matchAll(/\bvi\.(?:mock|doMock|unmock|importActual|importMock)\s*(?:<[^>]*>)?\s*\(\s*['"`]((?:@\/|\.{1,2}\/|\/src\/)[^'"`\s$]+)['"`]/g)) {
    addLocal(match[1]);
  }

  // Test-side file literals (e.g. spawned scripts, stylesheets, fixtures, JSON configs; omits .md so docs edits stay 0 tests)
  for (const match of cleaned.matchAll(/['"`]([\w@./-]+\.(?:[cm]?[jt]sx?|json|css|scss|py|sh|wasm|onnx|txt|csv))['"`]/g)) {
    const raw = match[1].split(/[?#]/)[0];
    if (!raw) continue;
    if (raw.startsWith('@/') || raw.startsWith('/src/') || raw.startsWith('.')) {
      addLocal(raw);
      continue;
    }
    for (const candidate of [
      normalizePath(relative(root, resolve(root, dirname(normalizedFile), raw))),
      normalizePath(relative(root, resolve(root, raw))),
    ]) {
      if (!candidate || candidate.startsWith('..') || candidate.startsWith('/') || isForbiddenPath(candidate)) continue;
      if (existsSync(resolve(root, candidate))) targets.add(candidate);
    }
  }

  return { targets, directImports, importBindings, reexportBindings };
}

/**
 * Extract repository-relative dependency candidates referenced by `file`.
 * - Non-test sources: static value `import`/`export ... from`, side-effect `import '...'`, and
 *   `new URL('...', import.meta.url)` literals ONLY (never `import('...')` dynamic imports or type-only edges).
 * - Test files: static value imports PLUS `new URL('...', import.meta.url)`, dynamic `import('...')`,
 *   `vi.mock('...')` family, and quoted file literals (including `.css`/`.scss`) pointing to repository files.
 * @param {string} file @param {string} source @param {string} root @param {{ isTest?: boolean }} [options]
 * @returns {Set<string>}
 */
export function extractEdges(file, source, root, options = {}) {
  return extractDetailedEdges(file, source, root, options).targets;
}

/**
 * Source `import('...')` edges only. Not followed in general (they link the store and image hubs into one cycle), but a
 * changed file that no test reaches any other way is traced through its lazy importers, so it never selects nothing
 * while a lazy consumer is under test.
 * @param {string} file @param {string} source @param {string} root
 * @returns {Set<string>}
 */
export function dynamicEdges(file, source, root) {
  /** @type {Set<string>} */
  const targets = new Set();
  for (const match of stripComments(source).matchAll(/\bimport\s*\(\s*['"`]((?:@\/|\.{1,2}\/|\/src\/)[^'"`\s$]+)['"`]\s*\)/g)) {
    for (const candidate of resolveLocalCandidates(normalizePath(file), match[1], root)) targets.add(candidate);
  }
  return targets;
}

/**
 * Walk `src/`, `scripts/`, and `tests/unit/` only, skipping forbidden directories.
 * @param {string} root
 * @returns {string[]}
 */
export function scanSourceFiles(root = ROOT) {
  /** @type {string[]} */
  const files = [];
  const walk = (/** @type {string} */ relDir) => {
    if (isForbiddenPath(relDir)) return;
    const absDir = resolve(root, relDir);
    if (!existsSync(absDir)) return;
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const name = entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(name) || /held?out/i.test(name)) continue;
        walk(`${relDir}/${name}`);
      } else if (entry.isFile()) {
        const relFile = `${relDir}/${name}`;
        if (isForbiddenPath(relFile)) continue;
        if (SOURCE_FILE.test(name) && !DECLARATION_FILE.test(name)) files.push(relFile);
      }
    }
  };
  for (const folder of SCAN_ROOTS) walk(folder);
  return files.sort();
}

/**
 * Uncommitted + untracked changed files relative to HEAD; when the working tree is clean, falls back to
 * committed branch changes since `merge-base HEAD origin/main` (or `main`), never walking photo fixtures or `.tmp/`.
 * @param {string} [root]
 * @returns {{ files: string[], base: string | null }}
 */
export function readChangedFilesWithBase(root = ROOT) {
  const git = (/** @type {string[]} */ args) => spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const parsePaths = (/** @type {string} */ raw) => [...new Set(
    raw.split('\0').filter(Boolean).map(normalizePath).filter(file => !isForbiddenPath(file)),
  )].sort();

  const diff = git(['diff', '--name-only', '-z', '--no-renames', 'HEAD', '--']);
  if (diff.status !== 0) {
    throw new Error(`git diff failed (status ${String(diff.status)}): ${(diff.stderr ?? '').trim()}`);
  }
  const untracked = git([
    'ls-files', '--others', '--exclude-standard',
    '--exclude=/tests/fixtures/photos/', '--exclude=/.tmp/', '-z',
  ]);
  if (untracked.status !== 0) {
    throw new Error(`git ls-files failed (status ${String(untracked.status)}): ${(untracked.stderr ?? '').trim()}`);
  }
  const working = parsePaths(diff.stdout + untracked.stdout);
  if (working.length > 0) return { files: working, base: null };

  for (const ref of FALLBACK_BASE_REFS) {
    const verified = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (verified.status !== 0) continue;
    const mergeBase = git(['merge-base', 'HEAD', ref]);
    if (mergeBase.status !== 0) continue;
    const baseSha = mergeBase.stdout.trim();
    if (!baseSha) continue;
    const committed = git(['diff', '--name-only', '-z', '--no-renames', `${baseSha}..HEAD`, '--']);
    if (committed.status !== 0) {
      throw new Error(`git diff ${baseSha}..HEAD failed (status ${String(committed.status)}): ${(committed.stderr ?? '').trim()}`);
    }
    return { files: parsePaths(committed.stdout), base: ref };
  }

  return { files: [], base: null };
}

/**
 * Uncommitted + untracked changed files relative to HEAD (or committed changes since merge-base with
 * `origin/main` / `main` when the working tree is clean), never walking photo fixtures or `.tmp/`.
 * @param {string} [root]
 * @returns {string[]}
 */
export function readChangedFiles(root = ROOT) {
  return readChangedFilesWithBase(root).files;
}

/**
 * Rank candidate tests from cheapest to most expensive deterministically.
 * @param {string} file @param {Set<string>} exactColocated @param {Set<string>} dottedColocated @param {Map<string, number>} sizes
 */
function testCostTuple(file, exactColocated, dottedColocated, sizes) {
  const locality = exactColocated.has(file) ? 0 : dottedColocated.has(file) ? 1 : 2;
  const kind = /\.browser\.test\./.test(file) ? 3
    : /\.process\.test\./.test(file) ? 2
      : file.endsWith('.tsx') ? 1
        : 0;
  const bytes = sizes.get(file) ?? 0;
  return [locality, kind, bytes];
}

/**
 * @param {Iterable<string>} files
 * @param {Set<string>} exactColocated
 * @param {Set<string>} dottedColocated
 * @param {Map<string, number>} sizes
 */
function sortCheapest(files, exactColocated, dottedColocated, sizes) {
  return [...files].sort((a, b) => {
    const ca = testCostTuple(a, exactColocated, dottedColocated, sizes);
    const cb = testCostTuple(b, exactColocated, dottedColocated, sizes);
    for (let i = 0; i < ca.length; i++) if (ca[i] !== cb[i]) return ca[i] - cb[i];
    return a.localeCompare(b);
  });
}

/**
 * Select a bounded set of fast unit tests for `changed` files.
 * @param {{
 *   root?: string,
 *   changed: string[],
 *   all?: boolean,
 *   includePhotoTests?: boolean,
 *   hubDirectLimit?: number,
 *   nonHubImporterLimit?: number,
 *   hop2PerParentLimit?: number,
 *   totalLimit?: number,
 *   files?: string[],
 * }} options
 */
export function selectFastTests(options) {
  const root = options.root ?? ROOT;
  const all = options.all ?? false;
  const includePhotoTests = options.includePhotoTests ?? false;
  const hubDirectLimit = options.hubDirectLimit ?? HUB_DIRECT_LIMIT;
  const nonHubImporterLimit = options.nonHubImporterLimit ?? NON_HUB_IMPORTER_LIMIT;
  const hop2PerParentLimit = options.hop2PerParentLimit ?? HOP2_PER_PARENT_LIMIT;
  const totalLimit = options.totalLimit ?? TOTAL_TEST_LIMIT;

  const changed = [...new Set(options.changed.map(normalizePath).filter(file => Boolean(file) && !isForbiddenPath(file)))].sort();
  const contractCandidates = matchingContractTests(changed, { scope: all ? 'all' : 'fast' });
  if (changed.length === 0 || (!changed.some(file => TEST_RELEVANT_CHANGE.test(file)) && contractCandidates.length === 0)) {
    return { selected: [], skippedPhotoTests: [], hubDamped: [], cappedFrom: null, changed };
  }

  const scannedFiles = options.files ?? scanSourceFiles(root);
  /** @type {Set<string>} */
  const allTests = new Set();
  /** @type {Map<string, string[]>} */
  const testsByDir = new Map();
  /** @type {Map<string, number>} */
  const testSizes = new Map();
  /** @type {Map<string, Set<string>>} */
  const reverse = new Map();
  /** @type {Map<string, Map<string, { wildcard: boolean, names: Set<string> }>>} */
  const reverseImportBindings = new Map();
  /** @type {Map<string, Map<string, { wildcard: boolean, entries: { local: string, exported: string }[] }>>} */
  const reverseReexportBindings = new Map();
  /** @type {Map<string, Set<string>>} */
  const dynamicReverse = new Map();
  /** @type {Map<string, { exists: boolean, names: Set<string>, hasStarReexport: boolean }>} */
  const exportedSymbolsCache = new Map();

  const getExportedSymbols = (/** @type {string} */ relFile) => {
    let cached = exportedSymbolsCache.get(relFile);
    if (cached) return cached;
    const abs = resolve(root, relFile);
    if (!existsSync(abs)) {
      cached = { exists: false, names: new Set(), hasStarReexport: false };
    } else {
      const parsed = extractExportedSymbols(readFileSync(abs, 'utf8'));
      cached = { exists: true, names: parsed.names, hasStarReexport: parsed.hasStarReexport };
    }
    exportedSymbolsCache.set(relFile, cached);
    return cached;
  };

  for (const file of scannedFiles) {
    const abs = resolve(root, file);
    if (!existsSync(abs)) continue;
    const isTest = isVitestTestFile(file);
    const source = readFileSync(abs, 'utf8');
    if (isTest) {
      allTests.add(file);
      testSizes.set(file, Buffer.byteLength(source, 'utf8'));
      const dir = dirname(file);
      let list = testsByDir.get(dir);
      if (!list) { list = []; testsByDir.set(dir, list); }
      list.push(file);
    }
    if (!isTest) {
      for (const target of dynamicEdges(file, source, root)) {
        let callers = dynamicReverse.get(target);
        if (!callers) { callers = new Set(); dynamicReverse.set(target, callers); }
        callers.add(file);
      }
    }
    const { targets, importBindings, reexportBindings } = extractDetailedEdges(file, source, root, { isTest });
    for (const target of targets) {
      let callers = reverse.get(target);
      if (!callers) { callers = new Set(); reverse.set(target, callers); }
      callers.add(file);
    }
    for (const [target, binding] of importBindings) {
      let byImporter = reverseImportBindings.get(target);
      if (!byImporter) { byImporter = new Map(); reverseImportBindings.set(target, byImporter); }
      byImporter.set(file, binding);
    }
    for (const [target, binding] of reexportBindings) {
      let byImporter = reverseReexportBindings.get(target);
      if (!byImporter) { byImporter = new Map(); reverseReexportBindings.set(target, byImporter); }
      byImporter.set(file, binding);
    }
  }

  /** @type {Set<string>} */
  const skippedPhotoTests = new Set();
  /** @type {Set<string>} */
  const changedTests = new Set();
  /** @type {Set<string>} */
  const exactColocatedAll = new Set();
  /** @type {Set<string>} */
  const dottedColocatedAll = new Set();
  /** @type {Set<string>} */
  const directTestsBucket = new Set();
  /** @type {Set<string>} */
  const contractTestsBucket = new Set();
  /** @type {Set<string>} */
  const hop2TestsBucket = new Set();
  /** @type {{ file: string, total: number, kept: number }[]} */
  const hubDamped = [];

  const admit = (/** @type {string} */ testFile) => {
    if (!allTests.has(testFile)) return false;
    if (!includePhotoTests && isPhotoWalkingTest(testFile)) {
      skippedPhotoTests.add(testFile);
      return false;
    }
    return true;
  };

  for (const testFile of contractCandidates) {
    if (admit(testFile)) contractTestsBucket.add(testFile);
  }

  for (const file of changed) {
    if (isVitestTestFile(file)) {
      if (admit(file)) changedTests.add(file);
      continue;
    }

    const dir = dirname(file);
    const stem = basename(file).replace(/\.[^.]+$/, '');
    /** @type {Set<string>} */
    const exactColocated = new Set();
    /** @type {Set<string>} */
    const dottedColocated = new Set();
    for (const candidate of testsByDir.get(dir) ?? []) {
      const base = basename(candidate);
      if (base === `${stem}.test.ts` || base === `${stem}.test.tsx`) exactColocated.add(candidate);
      else if (base.startsWith(`${stem}.`) && /\.test\.tsx?$/.test(base)) dottedColocated.add(candidate);
    }

    const importers = reverse.get(file) ?? new Set();
    const reexporters = reverseReexportBindings.get(file);
    /** @type {Set<string>} */
    const directCandidates = new Set();
    /** @type {Set<string>} */
    const hop1NonTests = new Set();
    /** @type {{ barrel: string, symbols: Set<string>, wildcard: boolean }[]} */
    const barrelQueue = [];
    /** @type {Map<string, { wildcard: boolean, symbols: Set<string> }>} */
    const visitedBarrels = new Map();

    const enqueueBarrel = (/** @type {string} */ barrel, /** @type {Set<string>} */ symbols, /** @type {boolean} */ wildcard) => {
      if (!wildcard && symbols.size === 0) return;
      let seenState = visitedBarrels.get(barrel);
      if (!seenState) {
        seenState = { wildcard: false, symbols: new Set() };
        visitedBarrels.set(barrel, seenState);
      }
      if (seenState.wildcard) return;
      /** @type {Set<string>} */
      const freshSymbols = new Set();
      let freshWildcard = false;
      if (wildcard) {
        seenState.wildcard = true;
        freshWildcard = true;
      } else {
        for (const sym of symbols) {
          if (!seenState.symbols.has(sym)) {
            seenState.symbols.add(sym);
            freshSymbols.add(sym);
          }
        }
      }
      if (freshWildcard || freshSymbols.size > 0) {
        barrelQueue.push({ barrel, symbols: freshSymbols, wildcard: freshWildcard });
      }
    };

    for (const testFile of [...exactColocated, ...dottedColocated]) {
      if (admit(testFile)) directCandidates.add(testFile);
    }
    for (const importer of importers) {
      if (allTests.has(importer)) {
        if (admit(importer)) directCandidates.add(importer);
        continue;
      }
      const reexport = reexporters?.get(importer);
      if (reexport) {
        /** @type {Set<string>} */
        const exportedNames = new Set();
        let allSymbols = false;
        for (const pair of reexport.entries) exportedNames.add(pair.exported);
        if (reexport.wildcard) {
          const fileExports = getExportedSymbols(file);
          if (!fileExports.exists || fileExports.hasStarReexport) {
            allSymbols = true;
          } else {
            for (const sym of fileExports.names) {
              if (sym !== 'default') exportedNames.add(sym);
            }
          }
        }
        enqueueBarrel(importer, exportedNames, allSymbols);
        // The barrel also stays an ordinary parent, so this walk only ever adds tests: a test that reaches the barrel by
        // a dynamic import or a mock still runs, as it did before barrels were followed by symbol.
      }
      hop1NonTests.add(importer);
    }

    // Follow barrel re-exports transparently, keeping only importers whose clause names the changed file's exports.
    while (barrelQueue.length > 0) {
      const next = barrelQueue.shift();
      if (!next) break;
      const { barrel, symbols, wildcard } = next;

      for (const [consumer, binding] of reverseImportBindings.get(barrel) ?? []) {
        const matches = wildcard || binding.wildcard || [...binding.names].some(name => symbols.has(name));
        if (!matches) continue;
        if (allTests.has(consumer)) {
          if (admit(consumer)) directCandidates.add(consumer);
        } else {
          hop1NonTests.add(consumer);
        }
      }

      for (const [outerBarrel, reexport] of reverseReexportBindings.get(barrel) ?? []) {
        if (allTests.has(outerBarrel)) continue;
        /** @type {Set<string>} */
        const nextSymbols = new Set();
        let nextWildcard = false;
        if (reexport.wildcard) {
          if (wildcard) {
            nextWildcard = true;
          } else {
            for (const sym of symbols) {
              if (sym !== 'default') nextSymbols.add(sym);
            }
          }
        }
        for (const pair of reexport.entries) {
          if (pair.local === '*') {
            if (wildcard || symbols.size > 0) nextSymbols.add(pair.exported);
          } else if (wildcard || symbols.has(pair.local)) {
            nextSymbols.add(pair.exported);
          }
        }
        enqueueBarrel(outerBarrel, nextSymbols, nextWildcard);
      }
    }

    for (const t of exactColocated) exactColocatedAll.add(t);
    for (const t of dottedColocated) dottedColocatedAll.add(t);

    const isHub = importers.size > hubDirectLimit || directCandidates.size > hubDirectLimit;
    if (!all && directCandidates.size > hubDirectLimit) {
      const contractOnlyCount = matchingContractTests([file], { scope: 'fast' })
        .filter(testFile => contractTestsBucket.has(testFile) && !directCandidates.has(testFile)).length;
      const directCap = Math.max(exactColocated.size, hubDirectLimit - contractOnlyCount);
      const ranked = sortCheapest(directCandidates, exactColocated, dottedColocated, testSizes);
      const kept = ranked.slice(0, directCap);
      hubDamped.push({ file, total: directCandidates.size, kept: kept.length });
      for (const t of kept) directTestsBucket.add(t);
    } else {
      for (const t of directCandidates) directTestsBucket.add(t);
    }

    // Hop-2 importers through non-hub modules (<= nonHubImporterLimit non-test importers), with a per-parent
    // cheapest-first cap so heavily tested parents do not crowd out siblings. Skipped when the changed module
    // itself is already a hub unless `--all` is passed.
    let hop2AddedForFile = 0;
    if (all || !isHub) {
      for (const mid of hop1NonTests) {
        const midImporters = reverse.get(mid);
        if (!midImporters) continue;
        if (!all) {
          let nonTestCount = 0;
          for (const hop2 of midImporters) {
            if (!allTests.has(hop2)) nonTestCount++;
          }
          if (nonTestCount > nonHubImporterLimit) continue;
        }
        /** @type {string[]} */
        const midTests = [];
        for (const hop2 of midImporters) {
          if (allTests.has(hop2) && !directCandidates.has(hop2) && admit(hop2)) {
            midTests.push(hop2);
          }
        }
        const kept = !all && midTests.length > hop2PerParentLimit
          ? sortCheapest(midTests, exactColocated, dottedColocated, testSizes).slice(0, hop2PerParentLimit)
          : midTests;
        for (const hop2 of kept) {
          hop2TestsBucket.add(hop2);
          hop2AddedForFile++;
        }
      }
    }

    // Fail closed: a changed module that no test reaches by a static import or a neighbouring file is traced through
    // the modules that load it lazily, and through the tests beside or above those.
    const reached = directCandidates.size > 0 || hop2AddedForFile > 0;
    if (!reached) {
      for (const lazy of dynamicReverse.get(file) ?? []) {
        for (const testFile of testsByDir.get(dirname(lazy)) ?? []) {
          const lazyStem = basename(lazy).replace(/\.[^.]+$/, '');
          if (basename(testFile).startsWith(`${lazyStem}.`) && admit(testFile)) hop2TestsBucket.add(testFile);
        }
        for (const importer of reverse.get(lazy) ?? []) {
          if (allTests.has(importer) && admit(importer)) hop2TestsBucket.add(importer);
        }
      }
    }
  }

  /** @type {string[]} */
  const ordered = [];
  /** @type {Set<string>} */
  const seen = new Set();
  const pushAll = (/** @type {string[]} */ list) => {
    for (const item of list) {
      if (seen.has(item)) continue;
      seen.add(item);
      ordered.push(item);
    }
  };

  pushAll([...changedTests].sort());
  pushAll([...contractTestsBucket].sort());
  pushAll(sortCheapest(directTestsBucket, exactColocatedAll, dottedColocatedAll, testSizes));
  pushAll(sortCheapest(hop2TestsBucket, exactColocatedAll, dottedColocatedAll, testSizes));

  let cappedFrom = null;
  let finalList = ordered;
  if (!all && ordered.length > totalLimit) {
    cappedFrom = ordered.length;
    // The cap never drops a changed test, a contract scanner, or a test named after a changed file; only the wider reach is trimmed.
    const protectedTests = ordered.filter(file => changedTests.has(file) || contractTestsBucket.has(file) || exactColocatedAll.has(file));
    const rest = ordered.filter(file => !changedTests.has(file) && !contractTestsBucket.has(file) && !exactColocatedAll.has(file));
    finalList = [...protectedTests, ...rest.slice(0, Math.max(0, totalLimit - protectedTests.length))];
  }

  return {
    selected: [...finalList].sort(),
    skippedPhotoTests: [...skippedPhotoTests].sort(),
    hubDamped,
    cappedFrom,
    changed,
  };
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  let dryRun = false;
  let all = false;
  let includePhotoTests = false;
  /** @type {string[]} */
  const explicitChanged = [];
  /** @type {string[]} */
  const forwardedArgs = [];
  let forwarding = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (forwarding) {
      forwardedArgs.push(arg);
      continue;
    }
    if (arg === '--') {
      forwarding = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--all') {
      all = true;
    } else if (arg === '--include-photo-tests') {
      includePhotoTests = true;
    } else if (arg === '--changed' && argv[i + 1]) {
      explicitChanged.push(argv[++i]);
    } else if (arg.startsWith('--changed=')) {
      explicitChanged.push(arg.slice('--changed='.length));
    } else {
      forwardedArgs.push(arg);
    }
  }

  return { dryRun, all, includePhotoTests, explicitChanged, forwardedArgs };
}

/**
 * CLI entrypoint.
 * @param {string[]} [argv]
 * @param {{
 *   root?: string,
 *   log?: (line: string) => void,
 *   runVitest?: (args: string[], root: string) => number,
 *   getChanged?: (root: string) => string[],
 * }} [io]
 */
export function runTestFast(argv = process.argv.slice(2), io = {}) {
  const root = io.root ?? ROOT;
  const log = io.log ?? ((line) => console.log(line));
  const runVitest = io.runVitest ?? ((args, cwd) => {
    const result = spawnSync(NPX, ['vitest', 'run', '--passWithNoTests', ...args], {
      cwd,
      stdio: 'inherit',
    });
    return result.status ?? 1;
  });

  const options = parseArgs(argv);
  const started = Date.now();
  /** @type {string[]} */
  let changed;
  /** @type {string | null} */
  let diffBase = null;
  if (options.explicitChanged.length > 0) {
    changed = options.explicitChanged;
  } else if (io.getChanged) {
    changed = io.getChanged(root);
  } else {
    const detected = readChangedFilesWithBase(root);
    changed = detected.files;
    diffBase = detected.base;
  }
  if (diffBase !== null) {
    log(`test:fast: working tree clean; diffing committed changes against merge-base with ${diffBase}`);
  }
  const forcing = changed.map(normalizePath).filter(file => !isForbiddenPath(file) && forcesFullRun(file));
  if (forcing.length > 0) {
    log(`test:fast: shared test infrastructure changed (${forcing.slice(0, 3).join(', ')}${forcing.length > 3 ? ', ...' : ''}); running every unit test`);
    const excludes = options.includePhotoTests ? []
      : [...PHOTO_WALKING_BASENAMES].map(name => `**/${name}`).concat('**/methodLocalMarginText.catalogue-*.test.ts')
        .flatMap(glob => ['--exclude', glob]);
    if (options.dryRun) {
      log(`vitest run ${[...options.forwardedArgs, ...excludes].join(' ')}`);
      return 0;
    }
    return runVitest([...options.forwardedArgs, ...excludes], root);
  }
  const selection = selectFastTests({
    root,
    changed,
    all: options.all,
    includePhotoTests: options.includePhotoTests,
  });
  const elapsedMs = Date.now() - started;

  if (selection.skippedPhotoTests.length > 0) {
    const names = selection.skippedPhotoTests.map(file => basename(file)).join(', ');
    log(`test:fast: skipped ${selection.skippedPhotoTests.length} photo-walking suite(s): ${names} (pass --include-photo-tests to include)`);
  }

  if (selection.selected.length === 0) {
    const code = selection.changed.filter(file => /\.(?:[cm]?[jt]sx?)$/.test(file) && !isVitestTestFile(file));
    if (code.length > 0) log(`test:fast: no test reaches ${code.slice(0, 3).join(', ')}${code.length > 3 ? ', ...' : ''}; run npm run gate for wider cover`);
    log(`test:fast: 0 matching tests for ${selection.changed.length} changed file(s) (${elapsedMs} ms); skipping vitest.`);
    return 0;
  }

  const notes = [];
  if (selection.hubDamped.length > 0) {
    notes.push(`hub-damped ${selection.hubDamped.map(h => `${basename(h.file)} ${h.total}->${h.kept}`).join(', ')}`);
  }
  if (selection.cappedFrom !== null) {
    notes.push(`capped ${selection.cappedFrom}->${selection.selected.length}`);
  }
  const suffix = notes.length > 0 ? ` [${notes.join('; ')}]` : '';
  log(`test:fast: selected ${selection.selected.length} test file(s) for ${selection.changed.length} changed file(s) in ${elapsedMs} ms${suffix}`);

  if (options.dryRun) {
    for (const file of selection.selected) log(file);
    return 0;
  }

  return runVitest([...options.forwardedArgs, ...selection.selected], root);
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  process.exit(runTestFast());
}
