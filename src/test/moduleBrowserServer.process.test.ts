import { spawn } from 'node:child_process';
import { access, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { startModuleBrowserServer } from './moduleBrowserServer';

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function allocateDeadPid(): Promise<number> {
  return await new Promise<number>((resolvePid, reject) => {
    const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
    const pid = child.pid;
    child.once('error', reject);
    child.once('exit', () => {
      if (typeof pid !== 'number' || pid <= 0) {
        reject(new Error('Failed to capture exited child PID.'));
        return;
      }
      resolvePid(pid);
    });
  });
}

function isInsideDirectory(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

describe('startModuleBrowserServer cache isolation and stale sweep', () => {
  const cleanupPaths: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanupPaths.length > 0) {
      const target = cleanupPaths.pop()!;
      await rm(target, { recursive: true, force: true });
    }
  });

  it('creates its cache directory under os.tmpdir() outside the repo and removes it on close', async () => {
    const repoRoot = await realpath(process.cwd());
    const tempRoot = await realpath(tmpdir());
    const { server, url } = await startModuleBrowserServer();
    const cacheDir = await realpath(server.config.cacheDir);
    try {
      expect(url).toContain('/__module_browser_test__.html');
      expect(isInsideDirectory(repoRoot, cacheDir)).toBe(false);
      expect(isInsideDirectory(tempRoot, cacheDir)).toBe(true);
      expect(relative(tempRoot, cacheDir)).toMatch(new RegExp(`^gimpshop-module-browser-${process.pid}-`));
      expect(await exists(cacheDir)).toBe(true);
    } finally {
      await server.close();
    }
    expect(await exists(cacheDir)).toBe(false);
  });

  it('sweeps dead-pid sibling dirs on start while keeping live-pid and unrelated dirs', async () => {
    const tempRoot = await realpath(tmpdir());
    const deadPid = await allocateDeadPid();
    const deadDir = await mkdtemp(join(tempRoot, `gimpshop-module-browser-${deadPid}-`));
    const liveSelfDir = await mkdtemp(join(tempRoot, `gimpshop-module-browser-${process.pid}-`));
    const liveParentDir = await mkdtemp(join(tempRoot, `gimpshop-module-browser-${process.ppid}-`));
    const unrelatedDir = await mkdtemp(join(tempRoot, 'gimpshop-unrelated-'));
    cleanupPaths.push(deadDir, liveSelfDir, liveParentDir, unrelatedDir);

    const { server } = await startModuleBrowserServer();
    try {
      expect(await exists(deadDir)).toBe(false);
      expect(await exists(liveSelfDir)).toBe(true);
      expect(await exists(liveParentDir)).toBe(true);
      expect(await exists(unrelatedDir)).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('keeps sibling dirs when process liveness probing throws EPERM', async () => {
    const tempRoot = await realpath(tmpdir());
    const probePid = await allocateDeadPid();
    const restrictedDir = await mkdtemp(join(tempRoot, `gimpshop-module-browser-${probePid}-`));
    cleanupPaths.push(restrictedDir);

    const originalKill = process.kill.bind(process);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((pid: number, signal?: string | number) => {
      if (pid === probePid && signal === 0) {
        const error = Object.assign(new Error('EPERM'), { code: 'EPERM' });
        throw error;
      }
      return originalKill(pid, signal as number);
    });

    const { server } = await startModuleBrowserServer();
    try {
      expect(killSpy).toHaveBeenCalledWith(probePid, 0);
      expect(await exists(restrictedDir)).toBe(true);
    } finally {
      await server.close();
    }
  });
});
