// @ts-check
import { spawnSync } from 'node:child_process';

export const PYTHON_ENV_VAR = 'ENGINE_GUARD_PYTHON';

export const PYTHON_CANDIDATES = Object.freeze([
  'python3',
  'python3.11',
  '/opt/homebrew/bin/python3.11',
  '/usr/local/bin/python3.11',
  '/usr/local/bin/python3',
  '/opt/homebrew/bin/python3.12',
  '/opt/homebrew/bin/python3',
]);

const PROBE_SCRIPT = 'import numpy, scipy, sys; print(sys.executable)';
const PROBE_TIMEOUT_MS = 5_000;

/**
 * Probe one candidate interpreter in isolated mode (`-I`) for NumPy and SciPy.
 * Returns the resolved executable path, or null when the interpreter is absent or lacks the modules.
 * @param {string} candidate
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string | null}
 */
export function probeIsolatedPython(candidate, env = process.env) {
  const result = spawnSync(candidate, ['-I', '-c', PROBE_SCRIPT], {
    encoding: 'utf8',
    timeout: PROBE_TIMEOUT_MS,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: env.PATH ?? '',
      OPENBLAS_NUM_THREADS: '1',
      OMP_NUM_THREADS: '1',
      MKL_NUM_THREADS: '1',
    },
  });
  if (result.error || result.status !== 0) return null;
  const reported = result.stdout?.trim();
  return reported || candidate;
}

/** @type {Map<string, string>} */
const cache = new Map();

/** Clear the in-process resolution cache. */
export function clearPythonResolutionCache() {
  cache.clear();
}

/**
 * Resolve one Python 3 interpreter that passes `-I -c "import numpy, scipy"`.
 * Checks `ENGINE_GUARD_PYTHON` first, then probes the known candidates in order.
 * Fails loudly with a one-line remedy when no interpreter qualifies.
 * @param {{
 *   env?: NodeJS.ProcessEnv;
 *   candidates?: readonly string[];
 *   probe?: (candidate: string, env?: NodeJS.ProcessEnv) => string | null;
 *   useCache?: boolean;
 * }} [options]
 * @returns {string}
 */
export function resolveIsolatedPython(options = {}) {
  const env = options.env ?? process.env;
  const candidates = options.candidates ?? PYTHON_CANDIDATES;
  const probe = options.probe ?? probeIsolatedPython;
  const useCache = options.useCache
    ?? (options.env === undefined && options.candidates === undefined && options.probe === undefined);
  const configured = env[PYTHON_ENV_VAR]?.trim() ?? '';
  const cacheKey = `${configured}\0${env.PATH ?? ''}`;
  if (useCache && cache.has(cacheKey)) return /** @type {string} */ (cache.get(cacheKey));

  if (configured) {
    const resolved = probe(configured, env);
    if (!resolved) {
      throw new Error(
        `${PYTHON_ENV_VAR}=${configured} failed isolated check (\`-I -c "import numpy, scipy"\`). Fix or unset ${PYTHON_ENV_VAR}, or install numpy and scipy in an isolated Python 3 interpreter.`,
      );
    }
    if (useCache) cache.set(cacheKey, resolved);
    return resolved;
  }

  for (const candidate of candidates) {
    const resolved = probe(candidate, env);
    if (resolved) {
      if (useCache) cache.set(cacheKey, resolved);
      return resolved;
    }
  }

  throw new Error(
    `No isolated Python 3 with NumPy and SciPy found (probed: ${candidates.join(', ')}). Install numpy and scipy in a Python 3 interpreter that passes \`python3 -I -c "import numpy, scipy"\` or set ${PYTHON_ENV_VAR}=/path/to/python3.`,
  );
}
