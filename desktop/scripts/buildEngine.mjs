// Builds the image engine that ships inside the desktop app: one esbuild ESM bundle of
// `scripts/generalImageWorker/engine.ts`, plus the tracked helper files it reads beside itself at run
// time, laid out as in the repo under `.tmp/desktop-engine/`. electron-builder copies that folder to
// `Contents/Resources/engine/`. Plain node and desktop's own esbuild; nothing is downloaded.
//
// - Helpers: tracked, non-test `scripts/generalImageWorker/*.py` and `*.mjs` (pythonPreludes.ts and the
//   native runners read them next to the bundle; geminiJpegDecode.ts starts the `.mjs` worker). The
//   `.mjs` ones are bundled too: the app has no `node_modules` beside the engine to import from.
// - Runtime: tracked, non-test `runtime/general-image-worker/*` (lamaNativeRunner.ts reads it at
//   `<bundle>/../../runtime/general-image-worker`).
// - It refuses held-out paths and fails on any esbuild warning about an import it could not bind.

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENGINE_ENTRY = 'scripts/generalImageWorker/engine.ts';
export const ENGINE_BUNDLE = 'scripts/generalImageWorker/engine.mjs';
export const ENGINE_OUT = '.tmp/desktop-engine';
const HELPER_DIR = 'scripts/generalImageWorker';
const RUNTIME_DIR = 'runtime/general-image-worker';

/** Lets the bundle's CommonJS dependencies call `require` from an ES module. */
export const ENGINE_BANNER = "import{createRequire as __cr}from'module';const require=__cr(import.meta.url);";

/** esbuild warnings that mean an import was not bound to real code. */
const IMPORT_WARNING_IDS = new Set(['import-is-undefined', 'require-resolve-not-external', 'unsupported-require-call', 'unsupported-dynamic-import']);

/** True when a path names a held-out folder. */
export function isHoldoutPath(value) {
  return /hold-?out|held-?out/i.test(String(value));
}

/** True for tests, fixtures and benches: never shipped. */
export function isExcluded(path) {
  const base = nodePath.posix.basename(path);
  return path.split('/').includes('__fixtures__')
    || /bench/i.test(path)
    || /_test\.py$/.test(base)
    || /^test_.*\.py$/.test(base)
    || /\.test\.[cm]?[jt]s$/.test(base);
}

/**
 * The files copied beside the bundle, as repo-relative paths, from `git ls-files` output. Only direct
 * children of the two folders; throws on a held-out path rather than skipping it.
 */
export function engineFiles(tracked) {
  const files = [];
  for (const path of tracked) {
    if (isHoldoutPath(path)) throw new Error(`buildEngine: refusing a held-out path: ${path}`);
    const dir = nodePath.posix.dirname(path);
    if (isExcluded(path)) continue;
    if (dir === HELPER_DIR && /\.(py|mjs)$/.test(path)) files.push(path);
    else if (dir === RUNTIME_DIR) files.push(path);
  }
  return files.sort();
}

/** Where each file goes: the same repo-relative path under the output folder. */
export function engineLayout(root, files) {
  const out = nodePath.join(root, ENGINE_OUT);
  return {
    out,
    bundle: nodePath.join(out, ENGINE_BUNDLE),
    copies: files.filter(path => !path.endsWith('.mjs')).map(path => ({ from: nodePath.join(root, path), to: nodePath.join(out, path) })),
    workers: files.filter(path => path.endsWith('.mjs')).map(path => ({ from: nodePath.join(root, path), to: nodePath.join(out, path) })),
  };
}

/** The esbuild options for the bundle, or for one worker that ships beside it. */
export function engineBuildOptions(root, { from, to } = { from: nodePath.join(root, ENGINE_ENTRY), to: nodePath.join(root, ENGINE_OUT, ENGINE_BUNDLE) }) {
  return {
    entryPoints: [from],
    outfile: to,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    alias: { '@': nodePath.join(root, 'src') },
    banner: { js: ENGINE_BANNER },
    minify: false,
    sourcemap: false,
    logLevel: 'silent',
  };
}

/** The warnings that fail the build. */
export function importWarnings(warnings) {
  return warnings.filter(warning => IMPORT_WARNING_IDS.has(warning.id) || /could not resolve/i.test(warning.text));
}

async function main() {
  const desktopDir = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
  const root = nodePath.dirname(desktopDir);
  if (isHoldoutPath(root)) throw new Error('buildEngine: the repo path names a held-out folder');
  const tracked = execFileSync('git', ['ls-files', '-z', '--', HELPER_DIR, RUNTIME_DIR], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(path => path !== '');
  const files = engineFiles(tracked);
  const layout = engineLayout(root, files);
  rmSync(layout.out, { recursive: true, force: true });

  const { build } = await import('esbuild');
  const results = await Promise.all([build(engineBuildOptions(root)), ...layout.workers.map(worker => build(engineBuildOptions(root, worker)))]);
  const warnings = results.flatMap(result => result.warnings);
  const bad = importWarnings(warnings);
  for (const warning of warnings) process.stderr.write(`buildEngine: esbuild warning [${warning.id}] ${warning.text}\n`);
  if (bad.length > 0) throw new Error(`buildEngine: ${String(bad.length)} unresolved import warning(s)`);

  let copied = 0;
  for (const { from, to } of layout.copies) {
    mkdirSync(nodePath.dirname(to), { recursive: true });
    copyFileSync(from, to);
    copied += statSync(to).size;
  }
  const bundled = [layout.bundle, ...layout.workers.map(({ to }) => to)].reduce((sum, path) => sum + statSync(path).size, 0);
  process.stdout.write(`buildEngine: bundle ${String(bundled)} bytes, ${String(layout.copies.length)} helper files ${String(copied)} bytes, total ${String(bundled + copied)} bytes\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === nodePath.resolve(process.argv[1])) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
