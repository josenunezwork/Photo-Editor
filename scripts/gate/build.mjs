// @ts-check
// The gate's production build: `vite build` alone, because the gate's typecheck and typecheck:scripts steps already
// cover everything the package `build` script's `tsc -b` (tsconfig.json: src + vite.config.ts) checks. A build whose
// inputs did not move while it ran is stamped so the post-gate pin refresh can reuse its dist.
//
// The builder is named by package path, never by `npx vite`: `vite` and `rolldown-vite` both declare a `vite` bin, so
// which one `node_modules/.bin/vite` links to depends on install order. `GATE_ROLLDOWN=1` builds through rolldown-vite
// (same vite.config.ts); `GATE_ROLLDOWN=0` or `GATE_NATIVE_TOOLS=0` keeps Vite; a missing rolldown-vite falls back to Vite.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILD_STAMP, buildEnvironment, buildInputDigest, writeBuildStamp } from './buildStamp.mjs';

/** rolldown-vite is opt-in: see `ROLLDOWN_DEFAULT_REASON`. */
export const ROLLDOWN_BY_DEFAULT = false;
// Measured 2026-12-10 on rolldown-vite 7.3.1: it rejects `onlyExplicitManualChunks` and `sourcemapExcludeSources`, so
// chunk routing changes (220 Vite chunk names missing, 322 new), first-use closures fail the bundle guard, and the hidden
// source maps embed application source (privacy inspection fails). A rolldown dist is for measurement only.
export const ROLLDOWN_DEFAULT_REASON = 'rolldown-vite is not drop-in for vite.config.ts; GATE_ROLLDOWN=1 builds a measurement-only dist';

/** Node's flag for one whole-app build. Rollup keeps every module's syntax tree until the build ends: measured 2026-12-27, 7,268
 * modules of the desktop app's build left 3.5 GB after a full collection, and Node's own limit of about 4 GB stopped it on a busy Mac. */
export const BUILD_HEAP_FLAG = '--max-old-space-size=8192';

/** The CLI script of an installed package's `vite` bin, or null when the package is absent.
 * @param {string} root @param {'vite' | 'rolldown-vite'} name @param {(path: string) => boolean} [exists]
 */
export function viteBin(root, name, exists = existsSync) {
  const manifest = resolve(root, 'node_modules', name, 'package.json');
  if (!exists(manifest)) return null;
  /** @type {{ bin?: string | Record<string, string> }} */
  let pkg;
  try { pkg = JSON.parse(readFileSync(manifest, 'utf8')); } catch { return null; }
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.vite;
  if (!bin) return null;
  const path = resolve(root, 'node_modules', name, bin);
  return exists(path) ? path : null;
}

/** Which builder the gate runs, and why.
 * @param {Record<string, string | undefined>} env @param {string} root
 * @param {(root: string, name: 'vite' | 'rolldown-vite') => string | null} [find]
 * @returns {{ name: 'vite' | 'rolldown-vite', bin: string | null, note: string }}
 */
export function chooseBuilder(env, root, find = viteBin) {
  const vite = () => find(root, 'vite');
  if (env.GATE_NATIVE_TOOLS === '0') return { name: 'vite', bin: vite(), note: 'GATE_NATIVE_TOOLS=0: building with Vite' };
  const wanted = env.GATE_ROLLDOWN === '1' ? true : env.GATE_ROLLDOWN === '0' ? false : ROLLDOWN_BY_DEFAULT;
  if (!wanted) return { name: 'vite', bin: vite(), note: env.GATE_ROLLDOWN === '0' ? 'GATE_ROLLDOWN=0: building with Vite' : 'building with Vite' };
  const rolldown = find(root, 'rolldown-vite');
  if (rolldown) return { name: 'rolldown-vite', bin: rolldown, note: `building with rolldown-vite (${ROLLDOWN_DEFAULT_REASON})` };
  return { name: 'vite', bin: vite(), note: 'rolldown-vite is not installed; falling back to Vite' };
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  rmSync(resolve(root, BUILD_STAMP), { force: true });
  const builder = chooseBuilder(process.env, root);
  console.log(`gate build: ${builder.note}`);
  if (!builder.bin) {
    console.error(`gate build: ${builder.name} is not installed (run npm ci)`);
    process.exitCode = 1;
    return;
  }
  const before = buildInputDigest(root);
  // Terser's result for an unchanged chunk and Tailwind's scan of an unchanged file are reused (scripts/build-cache.ts); the emitted bytes are the same.
  const result = spawnSync(process.execPath, [BUILD_HEAP_FLAG, builder.bin, 'build'], { cwd: root, stdio: 'inherit', env: { GIMPSHOP_BUILD_CACHE: '1', ...process.env } });
  const status = result.status ?? 1;
  if (status === 0) {
    const after = buildInputDigest(root);
    const env = buildEnvironment(process.env);
    // Pins measure the bundle Vite ships; a rolldown dist is never offered to `--reuse-dist`.
    if (builder.name !== 'vite') console.log('rolldown-vite dist is not stamped for pin reuse');
    else if (after === before) writeBuildStamp(root, { inputs: after, dist: env.GIMPSHOP_BUILD_OUT_DIR, env });
    else console.log('build inputs changed during the build; the dist is not stamped for reuse');
  }
  process.exitCode = status;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
