// @ts-check
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

/**
 * Read the exact qualified Node version pinned by the working-set runtime contract.
 * Both `scripts/gate.mjs` and `scripts/refresh-pins.mjs` enforce this version so
 * zlib gzip output (bundle-baseline.json) and native-entry admission never disagree.
 * @param {string} root
 */
export function qualifiedNodeVersion(root) {
  const runtimePath = resolve(root, 'scripts/featureProjects/workingSet/entry-runtime.json');
  const runtime = JSON.parse(readFileSync(runtimePath, 'utf8'));
  if (typeof runtime?.node !== 'string' || !/^v\d+\.\d+\.\d+$/.test(runtime.node)) {
    throw new Error(`Invalid qualified Node version in ${runtimePath}`);
  }
  return runtime.node;
}

/**
 * Locate an installed Node binary matching `version` in the local npx or nvm caches.
 * @param {string} version
 * @param {{ home?: string; probe?: (binary: string) => string | null }} [options]
 */
export function findInstalledNode(version, options = {}) {
  const home = options.home ?? process.env.HOME ?? homedir();
  const probe = options.probe ?? (binary => {
    const result = spawnSync(binary, ['-v'], { encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'] });
    return result.error || result.status !== 0 ? null : result.stdout.trim();
  });
  /** @type {string[]} */
  const candidates = [];
  const npxRoot = resolve(home, '.npm/_npx');
  if (existsSync(npxRoot)) {
    for (const entry of readdirSync(npxRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      const binary = resolve(npxRoot, entry.name, 'node_modules/node/bin/node');
      if (existsSync(binary)) candidates.push(binary);
    }
  }
  const nvmBinary = resolve(home, '.nvm/versions/node', version, 'bin/node');
  if (existsSync(nvmBinary)) candidates.push(nvmBinary);
  for (const candidate of candidates) {
    if (probe(candidate) === version) return candidate;
  }
  return null;
}

/**
 * Decide whether the current Node satisfies `requiredVersion`, can re-exec under a cached pinned Node,
 * or must fail loudly with a one-line remedy.
 * @param {{
 *   currentVersion: string;
 *   requiredVersion: string;
 *   env?: NodeJS.ProcessEnv;
 *   findNode?: (version: string) => string | null;
 *   label?: string;
 * }} options
 */
export function resolveQualifiedNodeAction({
  currentVersion,
  requiredVersion,
  env = process.env,
  findNode = version => findInstalledNode(version, { home: env.HOME }),
  label = 'The gate',
}) {
  if (currentVersion === requiredVersion) return { kind: /** @type {const} */ ('ok') };
  if (env.GATE_NODE_REEXECED !== '1') {
    const nodePath = findNode(requiredVersion);
    if (nodePath) {
      return { kind: /** @type {const} */ ('reexec'), nodePath, pathPrefix: dirname(nodePath) };
    }
  }
  const bareVersion = requiredVersion.replace(/^v/, '');
  return {
    kind: /** @type {const} */ ('error'),
    message: `${label} requires Node ${requiredVersion} (running ${currentVersion}). Populate the npx cache with \`npx -y node@${bareVersion} -v\` or put Node ${requiredVersion} first on PATH.`,
  };
}

/**
 * Ensure the current script runs under the pinned Node version.
 * Returns `{ reexeced: false }` when already on the qualified version, `{ reexeced: true, status }` after
 * re-executing under the cached pinned Node, or throws with a plain remedy when unavailable.
 * @param {{ root: string; scriptPath: string; argv: string[]; label?: string }} options
 */
export function ensureQualifiedNode({ root, scriptPath, argv, label = 'The gate' }) {
  const requiredNode = qualifiedNodeVersion(root);
  const action = resolveQualifiedNodeAction({
    currentVersion: process.version,
    requiredVersion: requiredNode,
    env: process.env,
    label,
  });
  if (action.kind === 'ok') return { reexeced: false, status: 0 };
  if (action.kind === 'reexec') {
    console.log(`${label} requires Node ${requiredNode} (running ${process.version}); re-executing under ${action.nodePath}.`);
    const child = spawnSync(action.nodePath, [scriptPath, ...argv], {
      cwd: root,
      stdio: 'inherit',
      env: {
        ...process.env,
        PATH: `${action.pathPrefix}:${process.env.PATH ?? ''}`,
        GATE_NODE_REEXECED: '1',
      },
    });
    if (child.error) throw child.error;
    return { reexeced: true, status: child.status ?? 1 };
  }
  throw new Error(action.message);
}
