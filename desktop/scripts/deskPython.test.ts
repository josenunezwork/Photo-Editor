/** What the desk's Python may be made of, and how what goes into the app is signed. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { Worker } from 'node:worker_threads';

import { describe, expect, it } from 'vitest';

import { checkPinned, deskPythonPlace, pinned } from './deskPython.mjs';
import { isDeskCode, layForApp, layPacker, signArgs, signingIdentity } from './packDeskPython.mjs';
import { PACKER_FILES } from './packagePlan.mjs';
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
      // It lies in another place than a working copy's: who made a result is known by this all the same.
      expect(readFileSync(join(tree, 'desk-is-ready'), 'utf8')).toBe(basename(made));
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

  it('takes along what packs a JPEG and a WebP again, and it works where there is no node_modules', async () => {
    const at = realpathSync(mkdtempSync(join(tmpdir(), 'desk-packer-')));
    try {
      layPacker(at);
      expect(readdirSync(at, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => relative(at, join(one.parentPath, one.name))).sort()).toEqual([...PACKER_FILES].sort());
      for (const [kind, begins] of [['jpeg', 'ffd8ff'], ['webp', '52494646']] as const) {
        const thread = new Worker(join(at, 'lossyPacker.mjs'), { workerData: { kind, width: 16, height: 16, data: new Uint8ClampedArray(16 * 16 * 4).fill(200), quality: 80, chroma: 2 } });
        const made = await new Promise<Uint8Array>((done, fail) => { thread.once('message', done); thread.once('error', fail); });
        expect([kind, Buffer.from(made).toString('hex').startsWith(begins)]).toEqual([kind, true]);
      }
    } finally { rmSync(at, { recursive: true, force: true }); }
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
