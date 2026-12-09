import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearPythonResolutionCache,
  PYTHON_CANDIDATES,
  PYTHON_ENV_VAR,
  resolveIsolatedPython,
} from './gate/pythonRuntime.mjs';

afterEach(() => {
  clearPythonResolutionCache();
});

describe('shared isolated Python resolver', () => {
  it('prefers ENGINE_GUARD_PYTHON over candidate probing and fails loudly when it is broken', () => {
    const probed: string[] = [];
    const ok = resolveIsolatedPython({
      env: { [PYTHON_ENV_VAR]: '/custom/python3.11', PATH: '/usr/bin' },
      candidates: ['/opt/homebrew/bin/python3.11'],
      probe: candidate => {
        probed.push(candidate);
        return candidate;
      },
    });
    expect(ok).toBe('/custom/python3.11');
    expect(probed).toEqual(['/custom/python3.11']);

    expect(() => resolveIsolatedPython({
      env: { [PYTHON_ENV_VAR]: '/broken/python3', PATH: '/usr/bin' },
      candidates: ['/opt/homebrew/bin/python3.11'],
      probe: () => null,
    })).toThrow(/ENGINE_GUARD_PYTHON=\/broken\/python3.*-I -c "import numpy, scipy"/);
  });

  it('skips interpreters without isolated numpy/scipy and returns the first working one', () => {
    const probed: string[] = [];
    const resolved = resolveIsolatedPython({
      env: { PATH: '/usr/bin:/bin' },
      candidates: ['python3', '/opt/homebrew/bin/python3.11', '/usr/local/bin/python3'],
      probe: candidate => {
        probed.push(candidate);
        return candidate === '/opt/homebrew/bin/python3.11' ? '/opt/homebrew/opt/python@3.11/bin/python3.11' : null;
      },
    });
    expect(probed).toEqual(['python3', '/opt/homebrew/bin/python3.11']);
    expect(resolved).toBe('/opt/homebrew/opt/python@3.11/bin/python3.11');
  });

  it('fails loudly with a one-line remedy when no candidate qualifies', () => {
    expect(() => resolveIsolatedPython({
      env: { PATH: '' },
      candidates: ['python3', '/missing/python3.11'],
      probe: () => null,
    })).toThrow(/No isolated Python 3 with NumPy and SciPy found.*ENGINE_GUARD_PYTHON=/);
  });

  it('finds a real isolated interpreter on this machine even when PATH only has /usr/bin', () => {
    expect(PYTHON_CANDIDATES).toContain('/opt/homebrew/bin/python3.11');
    expect(PYTHON_CANDIDATES).toContain('/usr/local/bin/python3');
    // CI installs its interpreter outside every fixed candidate and names it in ENGINE_GUARD_PYTHON, which the resolver
    // checks first; honour it so the real interpreter is still executed there. On this Mac it is unset.
    const named = process.env[PYTHON_ENV_VAR];
    const python = resolveIsolatedPython({ env: { PATH: '/usr/bin:/bin', ...(named ? { [PYTHON_ENV_VAR]: named } : {}) } });
    const out = execFileSync(python, ['-I', '-c', 'import numpy, scipy; print("OK")'], { encoding: 'utf8' });
    expect(out.trim()).toBe('OK');
  });
});
