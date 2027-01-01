/** What the desk's Python may be made of, and how what goes into the app is signed. */
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { checkPinned, deskPythonPlace, pinned } from './deskPython.mjs';
import { isDeskCode, signArgs, signingIdentity } from './packDeskPython.mjs';
import { deskEnv } from './pydesk/lockedPython';

describe('the Python of the desk', () => {
  it('is made of files from their makers alone, each with its length and sum', () => {
    for (const { bytes, name, sha256, url } of pinned().files) {
      expect(url, name).toMatch(/^https:\/\/(?:files\.pythonhosted\.org\/packages|github\.com\/astral-sh\/python-build-standalone\/releases\/download)\//u);
      expect(sha256, name).toMatch(/^[\da-f]{64}$/u);
      expect(bytes, name).toBeGreaterThan(0);
    }
  });

  it('refuses a file with one other byte, or one more', () => {
    const right = Buffer.from('a wheel'), file = { name: 'numpy', bytes: right.length, sha256: createHash('sha256').update(right).digest('hex') };
    expect(() => { checkPinned(right, file); }).not.toThrow();
    expect(() => { checkPinned(Buffer.from('a wheeL'), file); }).toThrow('numpy is not the file');
    expect(() => { checkPinned(Buffer.from('a wheel '), file); }).toThrow('numpy is not the file');
  });

  it('is looked for where it is made', () => { expect(deskEnv()).toBe(deskPythonPlace()); });

  it('takes along the code of a program, and no test or maker of it', () => {
    expect(['kernel.py', 'ownlock.py', 'cg/__init__.py', 'lock.sb', 'ownlock.sb'].every(isDeskCode)).toBe(true);
    expect(['test_kernel.py', 'tests/check/test_rims.py', 'cg/tests/one.py', 'setup.sh', 'pinned.json'].some(isDeskCode)).toBe(false);
  });

  it('gives up the check of the libraries’ maker only where there is no real identity', () => {
    expect(signArgs('-', 'x.entitlements').program).toContain('x.entitlements');
    const real = signArgs('Developer ID Application: Somebody', 'x.entitlements');
    for (const args of [real.library, real.program]) {
      expect(args).toEqual(expect.arrayContaining(['--timestamp', '--options', 'runtime']));
      expect(args).not.toContain('--entitlements');
    }
    expect(signingIdentity({ identity: '-', hardenedRuntime: false })).toBe('-');
    expect(() => signingIdentity({ identity: 'Developer ID Application: Somebody', hardenedRuntime: false })).toThrow('hardenedRuntime');
    expect(() => signingIdentity({ hardenedRuntime: false })).toThrow('no identity');
  });
});
