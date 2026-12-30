// @ts-check
// Declarative registry mapping repository tree-walking contract/boundary tests to the changed paths they scan.
// Both `scripts/gate/testFast.mjs` and `scripts/gate.mjs` read this module so edits to scanned files—including
// `.test.tsx` files when a scanner reads tests—trigger the matching contract tests without relying on static imports.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listsOnlyOwnTemporaryFolders } from '../ready/ownTemporaryFolders.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../..');
const DEFAULT_DATA_PATH = resolve(HERE, 'contractLinks.json');

/**
 * Matches test sources that enumerate repository files outside ordinary imports
 * (directory walks, glob walks, or `git ls-files` / `git grep` invocations).
 */
export const TREE_WALK_SOURCE_PATTERN = /\b(?:readdirSync|globSync|opendirSync|readdir|glob)\s*\(|\bgit\b[^;\n]*(?:ls-files|grep)|\[[^\]]*['"](?:ls-files|grep)['"]/;

/** Normalize separators to POSIX `/` and strip leading `./`. @param {string} value */
function normalizePath(value) {
  return value.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** Refuse photo fixtures, `.tmp/`, and any heldout/holdout path. @param {string} file */
function isForbiddenPath(file) {
  const normalized = normalizePath(file);
  return /^tests\/fixtures\/photos(?:\/|$)/i.test(normalized)
    || /^\.tmp(?:\/|$)/i.test(normalized)
    || /(?:^|\/)[^/]*h(?:eld|old)out[^/]*(?:\/|$)/i.test(normalized);
}

/** Strip block and full-line comments so prose notes do not trigger the tree-walk detector. @param {string} source */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

/**
 * True when a test file's code invokes a directory walk, glob walk, or `git ls-files` / `git grep`.
 * @param {string} source
 * @returns {boolean}
 */
export function isTreeWalkingTestSource(source) {
  return TREE_WALK_SOURCE_PATTERN.test(stripComments(source));
}

/**
 * Load and compile a contract-links manifest from disk.
 * @param {string} [dataPath]
 */
export function loadContractLinks(dataPath = DEFAULT_DATA_PATH) {
  /** @type {{ links: { test: string, reason: string, include: string[], exclude?: string[], scopes?: ('fast' | 'gate')[] }[], nonScanners: { test: string, reason: string }[] }} */
  const raw = JSON.parse(readFileSync(dataPath, 'utf8'));
  const links = raw.links.map(entry => ({
    test: normalizePath(entry.test),
    reason: entry.reason,
    include: entry.include.map(pattern => new RegExp(pattern)),
    includePatterns: [...entry.include],
    exclude: (entry.exclude ?? []).map(pattern => new RegExp(pattern)),
    excludePatterns: [...(entry.exclude ?? [])],
    scopes: entry.scopes ? [...entry.scopes] : /** @type {('fast' | 'gate')[]} */ (['fast', 'gate']),
  }));
  const nonScanners = (raw.nonScanners ?? []).map(entry => ({
    test: normalizePath(entry.test),
    reason: entry.reason,
  }));
  return { links, nonScanners };
}

const DEFAULT_MANIFEST = loadContractLinks(DEFAULT_DATA_PATH);

export const CONTRACT_LINKS = DEFAULT_MANIFEST.links;
export const NON_SCANNER_TREE_TESTS = DEFAULT_MANIFEST.nonScanners;

/**
 * Return the sorted contract scanner test files whose `include` / `exclude` patterns match any path in `changed`.
 * @param {readonly string[]} changed
 * @param {{ scope?: 'fast' | 'gate' | 'all', links?: typeof CONTRACT_LINKS }} [options]
 * @returns {string[]}
 */
export function matchingContractTests(changed, options = {}) {
  const scope = options.scope ?? 'all';
  const links = options.links ?? CONTRACT_LINKS;
  const normalized = changed
    .map(normalizePath)
    .filter(file => Boolean(file) && !isForbiddenPath(file));
  if (normalized.length === 0) return [];
  /** @type {Set<string>} */
  const matched = new Set();
  for (const link of links) {
    if (scope !== 'all' && !link.scopes.includes(scope)) continue;
    const hit = normalized.some(file =>
      link.include.some(pattern => pattern.test(file))
      && !link.exclude.some(pattern => pattern.test(file)),
    );
    if (hit) matched.add(link.test);
  }
  return [...matched].sort();
}

/**
 * Enumerate tracked test files under `src/`, `scripts/`, and `tests/unit/` via `git ls-files`
 * (never walking untracked or photo-fixture folders).
 * @param {string} [root]
 * @returns {string[]}
 */
export function trackedTestFiles(root = REPO_ROOT) {
  const listed = spawnSync('git', [
    'ls-files', '-z', '--cached', '--others', '--exclude-standard',
    '--exclude=*heldout*', '--exclude=*holdout*',
    '--exclude=/tests/fixtures/photos/', '--exclude=/.tmp/',
    '--', 'src', 'scripts', 'tests/unit',
  ], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (listed.status !== 0) {
    throw new Error(`git ls-files failed (status ${String(listed.status)}): ${(listed.stderr ?? '').trim()}`);
  }
  return [...new Set(
    listed.stdout
      .split('\0')
      .filter(Boolean)
      .map(normalizePath)
      .filter(file => !isForbiddenPath(file) && /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)),
  )].sort();
}

/**
 * Return tracked tree-walking test files that are neither registered in `links` nor justified in `nonScanners`.
 * @param {{
 *   root?: string,
 *   testFiles?: readonly string[],
 *   links?: typeof CONTRACT_LINKS,
 *   nonScanners?: typeof NON_SCANNER_TREE_TESTS,
 * }} [options]
 * @returns {string[]}
 */
export function findUnregisteredTreeWalkingTests(options = {}) {
  const root = options.root ?? REPO_ROOT;
  const links = options.links ?? CONTRACT_LINKS;
  const nonScanners = options.nonScanners ?? NON_SCANNER_TREE_TESTS;
  const registered = new Set([
    ...links.map(entry => entry.test),
    ...nonScanners.map(entry => entry.test),
  ]);
  const files = options.testFiles ?? trackedTestFiles(root);
  /** @type {string[]} */
  const missing = [];
  for (const rawFile of files) {
    const file = normalizePath(rawFile);
    if (isForbiddenPath(file) || registered.has(file)) continue;
    const abs = resolve(root, file);
    if (!existsSync(abs)) continue;
    const source = readFileSync(abs, 'utf8');
    if (isTreeWalkingTestSource(source) && !listsOnlyOwnTemporaryFolders(source)) missing.push(file);
  }
  return missing.sort();
}
