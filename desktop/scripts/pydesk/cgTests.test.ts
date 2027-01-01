/** The Python tests of cg and of its checks, each file a test of its own with its own time, four side by side. Skipped, or failing, as pyDesk.test.ts is. */
import { execFile, execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';

import { canTestDesk, deskEnv } from './lockedPython';

const PYTHON = resolve(import.meta.dirname, '../../python'), TESTS = join(PYTHON, 'test.sh');
const parts = execFileSync(TESTS, ['--list'], { encoding: 'utf8' }).trim().split('\n');

vi.setConfig({ maxConcurrency: 4 });

it('leaves no Python test of the desk out', () => {
  const files = readdirSync(PYTHON, { recursive: true, encoding: 'utf8' }).filter((path) => /(?:^|\/)test_[^/]*\.py$/u.test(path));
  expect([...parts.filter((part) => !part.startsWith('checks-')), 'tests/check/test_checks.py'].sort()).toEqual(files.sort());
});

describe.runIf(canTestDesk())('the Python tests of the desk', () => {
  it('has one place for its Python', () => {
    expect(execFileSync(join(PYTHON, 'setup.sh'), ['--where'], { encoding: 'utf8' }).trim()).toBe(deskEnv());
  });

  it.concurrent.for(parts)('%s', { timeout: 120_000 }, async (part, { signal }) => {
    const { stderr } = await promisify(execFile)(TESTS, [part], { encoding: 'utf8', signal });
    expect(stderr).toMatch(/^Ran [1-9]\d* tests? in .*\n\nOK$/mu);
  });
});
