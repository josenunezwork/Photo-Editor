// @ts-check
// `npm run native:jpeg-turbo` and the best-effort `postinstall`: makes sure the libjpeg-turbo decode add-on
// (native/jpeg-turbo-node, ADR 0266) is built for this Node, so the CLI and Method pipelines decode JPEGs natively
// instead of with the about 4x slower mozjpeg WASM fallback.
// - Add-on present and loadable here: nothing to do.
// - Otherwise, when clang and libjpeg-turbo's static libturbojpeg.a are on this machine: runs build.sh (60 s timeout).
// - Otherwise: one line saying why it skipped and how to install the library. Nothing is ever downloaded or installed.
// Every exit is 0, and it prints nothing when CI is set or GIMPSHOP_SKIP_NATIVE=1.
// "Loadable" mirrors scripts/marketplaceBatch/jpegTurboNative.ts's loader (that file is TypeScript, which plain node
// cannot import): require() succeeds, `decode` is a function and `abi` equals JPEG_TURBO_ADDON_ABI. The probe runs in a
// child process of this same Node binary, so an add-on built for another Node ABI, platform or architecture fails
// there (require throws) and is rebuilt rather than kept, and a fresh build can be re-probed despite require's cache.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Must equal JPEG_TURBO_ADDON_ABI in scripts/marketplaceBatch/jpegTurboNative.ts (ensureJpegTurbo.test.ts checks). */
export const EXPECTED_ADDON_ABI = 1;
export const DEFAULT_ADDON_PATH = join(root, '.tmp/native/turbo_decode.node');
export const DEFAULT_BUILD_SCRIPT = join(root, 'native/jpeg-turbo-node/build.sh');
export const DEFAULT_SOURCE = join(root, 'native/jpeg-turbo-node/turbo_decode.c');
export const BUILD_TIMEOUT_MS = 60_000;
const PREFIX = 'native:jpeg-turbo:';
const INSTALL_HINT = 'brew install jpeg-turbo, then npm run native:jpeg-turbo';

/** @typedef {{ ok: true } | { ok: false, reason: string }} ProbeResult */

/** @typedef {{ ok: true, prefix: string } | { ok: false, reason: string }} ToolchainResult */

/** @typedef {{ status: number | null, timedOut: boolean, stderr: string }} BuildResult */

/**
 * @typedef {object} EnsureDeps
 * @property {Record<string, string | undefined>} env
 * @property {string} addonPath
 * @property {string} buildScript
 * @property {number} timeoutMs
 * @property {(addonPath: string) => ProbeResult} probeAddon
 * @property {(addonPath: string) => boolean} isOlderThanSource
 * @property {(env: Record<string, string | undefined>) => ToolchainResult} findToolchain
 * @property {(buildScript: string, addonPath: string, prefix: string, timeoutMs: number) => BuildResult} runBuild
 * @property {(line: string) => void} log
 */

/** @typedef {'skipped-env' | 'ready' | 'built' | 'no-toolchain' | 'build-failed' | 'build-timeout' | 'built-unloadable' | 'error'} EnsureOutcome */

/** @param {Record<string, string | undefined>} env */
export function isSilenced(env) {
  if (env.GIMPSHOP_SKIP_NATIVE === '1') return true;
  const ci = env.CI;
  return ci !== undefined && ci !== '' && ci !== '0' && ci.toLowerCase() !== 'false';
}

/** Loads the add-on in a child of this Node, with the loader's checks. @param {string} addonPath @returns {ProbeResult} */
export function probeAddonInChild(addonPath) {
  if (!existsSync(addonPath)) return { ok: false, reason: 'missing' };
  const code = 'try{const m=require(process.argv[1]);'
    + 'if(typeof m.decode!=="function")throw new Error("no decode export");'
    + 'if(m.abi!==' + EXPECTED_ADDON_ABI + ')throw new Error("abi "+String(m.abi)+" (want ' + EXPECTED_ADDON_ABI + ')");'
    + '}catch(e){process.stderr.write(String(e&&e.message||e).split("\\n")[0]);process.exit(3)}';
  const child = spawnSync(process.execPath, ['-e', code, addonPath], { encoding: 'utf8', timeout: 15_000 });
  if (child.status === 0) return { ok: true };
  return { ok: false, reason: 'unloadable (' + (child.stderr.trim() || 'exit ' + String(child.status)) + ')' };
}

/** True when turbo_decode.c changed after the add-on was built (same test as jpegTurboNative.test.ts's ensureAddon).
 * @param {string} addonPath */
export function addonOlderThanSource(addonPath) {
  try { return statSync(addonPath).mtimeMs < statSync(DEFAULT_SOURCE).mtimeMs; } catch { return false; }
}

/** @param {string} cmd */
function commandExists(cmd) {
  const found = spawnSync('/bin/sh', ['-c', 'command -v "$1"', 'sh', cmd], { encoding: 'utf8', timeout: 5_000 });
  return found.status === 0 && found.stdout.trim() !== '';
}

/** clang (or $CC) plus a libjpeg-turbo prefix holding libturbojpeg.a and turbojpeg.h; never installs anything.
 * @param {Record<string, string | undefined>} env @returns {ToolchainResult} */
export function findToolchainOnMachine(env) {
  const cc = env.CC || 'clang';
  if (!commandExists(cc)) return { ok: false, reason: cc + ' not found (xcode-select --install)' };
  /** @type {string[]} */
  const candidates = [];
  if (env.JPEG_TURBO_PREFIX) candidates.push(env.JPEG_TURBO_PREFIX);
  else {
    if (commandExists('brew')) {
      const brew = spawnSync('brew', ['--prefix', 'jpeg-turbo'], { encoding: 'utf8', timeout: 10_000 });
      if (brew.status === 0 && brew.stdout.trim()) candidates.push(brew.stdout.trim());
    }
    candidates.push('/opt/homebrew/opt/jpeg-turbo', '/usr/local/opt/jpeg-turbo');
  }
  const prefix = candidates.find((p) => existsSync(join(p, 'lib/libturbojpeg.a')) && existsSync(join(p, 'include/turbojpeg.h')));
  if (!prefix) return { ok: false, reason: 'static libturbojpeg.a not found (' + INSTALL_HINT + ')' };
  return { ok: true, prefix };
}

/** @param {string} buildScript @param {string} addonPath @param {string} prefix @param {number} timeoutMs @returns {BuildResult} */
export function runBuildScript(buildScript, addonPath, prefix, timeoutMs) {
  const child = spawnSync('bash', [buildScript, addonPath], {
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    env: { ...process.env, JPEG_TURBO_PREFIX: prefix },
  });
  const timedOut = child.error !== undefined && /ETIMEDOUT/.test(String(/** @type {NodeJS.ErrnoException} */ (child.error).code));
  return { status: child.status, timedOut, stderr: child.stderr ?? '' };
}

/** @returns {EnsureDeps} */
export function defaultDeps() {
  return {
    env: process.env,
    addonPath: DEFAULT_ADDON_PATH,
    buildScript: DEFAULT_BUILD_SCRIPT,
    timeoutMs: BUILD_TIMEOUT_MS,
    probeAddon: probeAddonInChild,
    isOlderThanSource: addonOlderThanSource,
    findToolchain: findToolchainOnMachine,
    runBuild: runBuildScript,
    log: (line) => { process.stdout.write(line + '\n'); },
  };
}

/** One pass; prints at most one line and never throws. @param {Partial<EnsureDeps>} [overrides] @returns {EnsureOutcome} */
export function ensureJpegTurbo(overrides = {}) {
  const deps = { ...defaultDeps(), ...overrides };
  try {
    if (isSilenced(deps.env)) return 'skipped-env';
    const probed = deps.probeAddon(deps.addonPath);
    const ready = () => { deps.log(PREFIX + ' native JPEG decoder ready (' + deps.addonPath + ')'); return /** @type {const} */ ('ready'); };
    if (probed.ok && !deps.isOlderThanSource(deps.addonPath)) return ready();
    /** @type {{ ok: false, reason: string }} */
    const first = probed.ok ? { ok: false, reason: 'older than turbo_decode.c' } : probed;
    const tools = deps.findToolchain(deps.env);
    // A loadable add-on that is only older than its source keeps working (same ABI) when it cannot be rebuilt here.
    if (!tools.ok && probed.ok) return ready();
    if (!tools.ok) {
      deps.log(PREFIX + ' add-on ' + first.reason + '; skipped build: ' + tools.reason + '. JPEG decode stays on WASM (about 4x slower).');
      return 'no-toolchain';
    }
    const build = deps.runBuild(deps.buildScript, deps.addonPath, tools.prefix, deps.timeoutMs);
    if (build.timedOut) {
      deps.log(PREFIX + ' build.sh timed out after ' + Math.round(deps.timeoutMs / 1000) + ' s; JPEG decode stays on WASM. Retry: npm run native:jpeg-turbo');
      return 'build-timeout';
    }
    if (build.status !== 0) {
      const why = build.stderr.trim().split('\n').filter(Boolean).pop() ?? 'exit ' + String(build.status);
      deps.log(PREFIX + ' build.sh failed (' + why + '); JPEG decode stays on WASM. Retry: npm run native:jpeg-turbo');
      return 'build-failed';
    }
    const second = deps.probeAddon(deps.addonPath);
    if (!second.ok) {
      deps.log(PREFIX + ' built ' + deps.addonPath + ' but it is ' + second.reason + '; JPEG decode stays on WASM.');
      return 'built-unloadable';
    }
    deps.log(PREFIX + ' built native JPEG decoder (' + deps.addonPath + ', was ' + first.reason + ')');
    return 'built';
  } catch (error) {
    try { deps.log(PREFIX + ' skipped (' + (error instanceof Error ? error.message : String(error)) + ')'); } catch { /* never fail */ }
    return 'error';
  }
}

/** The CLI entry: one pass, exit 0 whatever happened. @param {Partial<EnsureDeps>} [overrides] */
export function main(overrides = {}) {
  const outcome = ensureJpegTurbo(overrides);
  process.exitCode = 0;
  return outcome;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
