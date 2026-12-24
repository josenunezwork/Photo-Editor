import { spawn } from 'node:child_process';
import { access, chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';

it('ends agy and removes the pictures when the engine itself is killed', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gia-agy-crash-'))), path = join(root, 'agy');
  let left: number | null = null;
  try {
    await writeFile(path, `#!${process.execPath}
      require('fs').writeFileSync(${JSON.stringify(join(root, 'up.json'))}, JSON.stringify({ pid: process.pid, directory: process.cwd() }));
      process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);`);
    await chmod(path, 0o700);
    const call = { executable: { path }, images: [{ bytes: [1], extension: 'jpg' }], prompt: 'x', resultRoot: root };
    const engine = spawn(process.execPath, [join(process.cwd(), 'node_modules/vite-node/vite-node.mjs'), '--script', join(import.meta.dirname, 'agyImageCrash.testHarness.ts'), JSON.stringify(call)], { stdio: 'ignore' });
    let up = null as { pid: number; directory: string } | null;
    while (!up) { up = JSON.parse(await readFile(join(root, 'up.json'), 'utf8').catch(() => 'null') || 'null') as typeof up; await new Promise(resolve => setTimeout(resolve, 10)); }
    engine.kill('SIGKILL');
    const { pid, directory } = up;
    left = pid;
    await vi.waitFor(async () => {
      expect(() => process.kill(pid, 0)).toThrow();
      await expect(access(dirname(directory))).rejects.toThrow();
    }, { timeout: 5_000, interval: 10 });
    left = null;
  } finally {
    if (left !== null) process.kill(left, 'SIGKILL');
    await rm(root, { recursive: true, force: true });
  }
});
