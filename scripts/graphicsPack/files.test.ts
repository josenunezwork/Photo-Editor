import { mkdtemp, open, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createOutput, writeExclusive } from './files';

it('cleans its failed exclusive write without deleting an existing collision', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'graphics-pack-write-')));
  try {
    await writeFile(join(root, 'source'), 'source stays');
    const handle = await open(join(root, 'source'), 'r');
    const prototype = Object.getPrototypeOf(handle) as { writeFile: typeof handle.writeFile };
    await handle.close();
    const folder = await createOutput(join(root, 'output'), 1024);
    const spy = vi.spyOn(prototype, 'writeFile').mockRejectedValueOnce(new Error('injected write failure'));
    try { await expect(writeExclusive(folder, 'case.pending', 'bytes')).rejects.toThrow('injected write failure'); }
    finally { spy.mockRestore(); }
    expect(await readdir(folder.path)).toEqual([]);
    await writeExclusive(folder, 'case.png', 'first');
    await expect(writeExclusive(folder, 'case.png', 'second')).rejects.toThrow();
    expect(await readFile(join(folder.path, 'case.png'), 'utf8')).toBe('first');
    expect(await readFile(join(root, 'source'), 'utf8')).toBe('source stays');
  } finally { await rm(root, { recursive: true, force: true }); }
});
