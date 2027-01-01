/** What the desk's Python may be made of, and how what goes into the app is signed. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { checkPinned, deskPythonPlace, pinned } from './deskPython.mjs';
import { isDeskCode, layForApp, signArgs, signingIdentity } from './packDeskPython.mjs';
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

  const [python] = pinned().files, kept = join(dirname(deskPythonPlace()), 'files');
  // Fetches nothing: it runs where the Python of the desk was made once.
  it.runIf(existsSync(join(kept, python.sha256)))('goes into the app fresh, whatever lies about on this Mac, and tells nobody whose Mac it was', { timeout: 60_000 }, async () => {
    const at = realpathSync(mkdtempSync(join(tmpdir(), 'desk-python-'))), home = process.env.HOME, tree = join(at, 'tree'), planted = 'lib/python3.12/site-packages/sitecustomize.py';
    try {
      const made = deskPythonPlace().replace(homedir(), at);
      mkdirSync(dirname(made), { recursive: true });
      symlinkSync(kept, join(dirname(made), 'files'));
      for (const one of [tree, made]) { mkdirSync(dirname(join(one, planted)), { recursive: true }); writeFileSync(join(one, planted), 'print("planted")'); writeFileSync(join(one, 'desk-is-ready'), ''); }
      process.env.HOME = at;
      await layForApp(tree, { ...pinned(), files: [python] });
      const files = readdirSync(tree, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name));
      expect(files.filter((one) => one.endsWith('.pyc')).length).toBeGreaterThan(500);
      expect(files.filter((one) => one.includes('sitecustomize') || readFileSync(one).includes(at))).toEqual([]);
    } finally { process.env.HOME = home; rmSync(at, { recursive: true, force: true }); }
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
