import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

const isAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

it('leaves no codex and no agy at work when the engine itself is killed', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gia-engine-crash-'))), path = join(root, 'cli'), up = join(root, 'up'), authFile = join(root, 'auth.json');
  const begun = async (): Promise<number[]> => (await readFile(up, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(Number);
  await writeFile(authFile, '{}');
  await writeFile(path, `#!${process.execPath}\nsetInterval(() => {}, 1000); require('fs').appendFileSync(${JSON.stringify(up)}, process.pid + '\\n');`, { mode: 0o700 });
  const { ctimeMs, dev, ino, mode, mtimeMs, size } = await stat(path), executable = { path, requestedPath: path, identity: [dev, ino, size, mtimeMs, ctimeMs, mode].join(':') };
  const engine = spawn(process.execPath, [join(process.cwd(), 'node_modules/vite-node/vite-node.mjs'), '--script', join(import.meta.dirname, 'engineCrash.testHarness.ts'), JSON.stringify({ authFile, executable })], { stdio: 'ignore', env: { ...process.env, TMPDIR: root } });
  try {
    // The codex server, a single question to agy, and the agy server that stays warm.
    await vi.waitFor(async () => { expect(await begun()).toHaveLength(3); }, { timeout: 15_000, interval: 10 });
    engine.kill('SIGKILL');
    await vi.waitFor(async () => { expect((await begun()).filter(isAlive)).toEqual([]); }, { timeout: 5_000, interval: 10 });
  } finally {
    engine.kill('SIGKILL');
    for (const pid of (await begun()).filter(isAlive)) process.kill(pid, 'SIGKILL');
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
