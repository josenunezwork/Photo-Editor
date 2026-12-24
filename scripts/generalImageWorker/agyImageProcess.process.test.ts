import { spawn } from 'node:child_process';
import { access, chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
it.each([
  ['while agy works', `process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);`],
  ['in the pause before a second try', `require('fs').writeFileSync('.agents/gate.jsonl', '"ready"\\n'); process.stderr.write('AGY_ERROR: {"status":"UNAVAILABLE","error_code":503}\\n'); process.exitCode = 1;`],
])('ends agy and removes the pictures when the engine itself is killed %s', async (when, body) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gia-agy-crash-'))), path = join(root, 'agy');
  let left: number | null = null;
  try {
    await writeFile(path, `#!${process.execPath}
      require('fs').writeFileSync(${JSON.stringify(join(root, 'up.json'))}, JSON.stringify({ pid: process.pid, directory: process.cwd() }));
      ${body}`);
    await chmod(path, 0o700);
    const call = { executable: { path }, images: [{ bytes: [1], extension: 'jpg' }], prompt: 'x', resultRoot: root, retryWaitMs: 60_000 };
    const engine = spawn(process.execPath, [join(process.cwd(), 'node_modules/vite-node/vite-node.mjs'), '--script', join(import.meta.dirname, 'agyImageCrash.testHarness.ts'), JSON.stringify(call)], { stdio: 'ignore' });
    let up = null as { pid: number; directory: string } | null;
    while (!up) { up = JSON.parse(await readFile(join(root, 'up.json'), 'utf8').catch(() => 'null') || 'null') as typeof up; await new Promise(resolve => setTimeout(resolve, 10)); }
    const { pid, directory } = up;
    left = pid;
    if (when.startsWith('in the pause')) while (await stat(join(directory, 'image-1.jpg')).then(() => alive(pid), () => false)) await new Promise(resolve => setTimeout(resolve, 10));
    engine.kill('SIGKILL');
    await vi.waitFor(async () => {
      expect(() => process.kill(pid, 0)).toThrow();
      await expect(access(directory)).rejects.toThrow();
    }, { timeout: 5_000, interval: 10 });
    left = null;
  } finally {
    if (left !== null) process.kill(left, 'SIGKILL');
    await rm(root, { recursive: true, force: true });
  }
});
