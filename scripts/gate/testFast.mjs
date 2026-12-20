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
export const TOTAL_TEST_LIMIT = 60;

const SCAN_ROOTS = ['src', 'scripts', 'tests/unit'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-agentic', '.tmp', 'fixtures', 'photos']);
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const TEST_RELEVANT_CHANGE = /\.(?:[cm]?[jt]sx?|json|css|scss|html|glsl|vert|frag|wgsl|py|sh|wasm|onnx|txt|csv|svg)$/;
const VITEST_TEST_FILE = /^(?:src\/.*\.test\.tsx?|(?:scripts|tests\/unit)\/.*\.test\.ts)$/;
const EXTENSIONS = [
  '.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.json',
  '/index.ts', '/index.tsx', '/index.mts', '/index.mjs', '/index.js',
];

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
  if (/\.(?:[cm]?[jt]sx?|json)$/.test(raw)) {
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

/** True when every named import/export binding inside `{ ... }` is prefixed with `type `. @param {string} clause */
function isAllTypeNamedClause(clause) {
  const trimmed = clause.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false;
  const body = trimmed.slice(1, -1).trim();
  if (!body) return true;
  const parts = body.split(',').map(part => part.trim()).filter(Boolean);
  return parts.length > 0 && parts.every(part => /^type\s+/.test(part));
}

/** Strip block comments and full-line comments without disturbing URLs inside string literals. @param {string} source */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

/**
 * Extract repository-relative dependency candidates referenced by `file`.
 * - Non-test sources: static value `import`/`export ... from` and side-effect `import '...'` ONLY
 *   (never `import('...')` dynamic imports, and never type-only imports/re-exports).
 * - Test files: static value imports PLUS dynamic `import('...')`, `vi.mock('...')` family, and
 *   quoted file literals pointing to repository files.
 * @param {string} file @param {string} source @param {string} root @param {{ isTest?: boolean }} [options]
 * @returns {Set<string>}
 */
export function extractEdges(file, source, root, options = {}) {
  const normalizedFile = normalizePath(file);
  const isTest = options.isTest ?? isVitestTestFile(normalizedFile);
  const cleaned = stripComments(source);
  /** @type {Set<string>} */
  const targets = new Set();
  const addLocal = (/** @type {string} */ specifier) => {
    for (const candidate of resolveLocalCandidates(normalizedFile, specifier, root)) targets.add(candidate);
  };

  // Side-effect static imports: `import './setup'`
  for (const match of cleaned.matchAll(/^[ \t]*import[ \t]+['"]((?:@\/|\.{1,2}\/|\/src\/)[^'"\s]+)['"]/gm)) {
    addLocal(match[1]);
  }

  // Static value `import ... from '...'` and `export ... from '...'` (no `(` or `;` before `from`,
  // so dynamic `import('...')` never matches).
  for (const match of cleaned.matchAll(/^[ \t]*(?:import|export)[ \t]+([^;()]*?)\bfrom[ \t]+['"]((?:@\/|\.{1,2}\/|\/src\/)[^'"\s]+)['"]/gm)) {
    const clause = match[1].trim();
    if (/^type(?:\s|$|\{|\*)/.test(clause)) continue;
    if (isAllTypeNamedClause(clause)) continue;
    addLocal(match[2]);
  }

  if (!isTest) return targets;

  // Test-side dynamic `import('...')`
  for (const match of cleaned.matchAll(/\bimport\s*\(\s*['"`]((?:@\/|\.{1,2}\/|\/src\/)[^'"`\s$]+)['"`]\s*\)/g)) {
    addLocal(match[1]);
  }

  // Test-side Vitest module mocks / actuals
  for (const match of cleaned.matchAll(/\bvi\.(?:mock|doMock|unmock|importActual|importMock)\s*(?:<[^>]*>)?\s*\(\s*['"`]((?:@\/|\.{1,2}\/|\/src\/)[^'"`\s$]+)['"`]/g)) {
    addLocal(match[1]);
  }

  // Test-side file literals (e.g. spawned scripts, fixtures, JSON configs; omits .md so docs edits stay 0 tests)
  for (const match of cleaned.matchAll(/['"`]([\w@./-]+\.(?:[cm]?[jt]sx?|json|py|sh|wasm|onnx|txt|csv))['"`]/g)) {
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

  return targets;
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
 * Uncommitted + untracked changed files relative to HEAD, never walking photo fixtures or `.tmp/`.
 * @param {string} [root]
 * @returns {string[]}
 */
export function readChangedFiles(root = ROOT) {
  const git = (/** @type {string[]} */ args) => spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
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
  const files = (diff.stdout + untracked.stdout)
    .split('\0')
    .filter(Boolean)
    .map(normalizePath)
    .filter(file => !isForbiddenPath(file));
  return [...new Set(files)].sort();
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
  /** @type {Map<string, Set<string>>} */
  const dynamicReverse = new Map();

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
    const edges = extractEdges(file, source, root, { isTest });
    for (const target of edges) {
      let callers = reverse.get(target);
      if (!callers) { callers = new Set(); reverse.set(target, callers); }
      callers.add(file);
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
    /** @type {Set<string>} */
    const directCandidates = new Set();
    /** @type {string[]} */
    const hop1NonTests = [];

    for (const testFile of [...exactColocated, ...dottedColocated]) {
      if (admit(testFile)) directCandidates.add(testFile);
    }
    for (const importer of importers) {
      if (allTests.has(importer)) {
        if (admit(importer)) directCandidates.add(importer);
      } else {
        hop1NonTests.push(importer);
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

    // Hop-2 importers through non-hub modules (<= nonHubImporterLimit importers), skipped when the
    // changed module itself is already a hub unless `--all` is passed.
    if (all || !isHub) {
      for (const mid of hop1NonTests) {
        const midImporters = reverse.get(mid);
        if (!midImporters) continue;
        if (!all && midImporters.size > nonHubImporterLimit) continue;
        for (const hop2 of midImporters) {
          if (allTests.has(hop2) && admit(hop2)) hop2TestsBucket.add(hop2);
        }
      }
    }

    // Fail closed: a changed module that no test reaches by a static import or a neighbouring file is traced through
    // the modules that load it lazily, and through the tests beside or above those.
    const reached = directCandidates.size > 0 || hop1NonTests.some(mid => (reverse.get(mid)?.size ?? 0) > 0);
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
  const getChanged = io.getChanged ?? readChangedFiles;
  const runVitest = io.runVitest ?? ((args, cwd) => {
    const result = spawnSync(NPX, ['vitest', 'run', '--passWithNoTests', ...args], {
      cwd,
      stdio: 'inherit',
    });
    return result.status ?? 1;
  });

  const options = parseArgs(argv);
  const started = Date.now();
  const changed = options.explicitChanged.length > 0 ? options.explicitChanged : getChanged(root);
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
