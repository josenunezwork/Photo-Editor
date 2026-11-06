import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { read } from './io';

vi.mock('node:fs/promises', async original => ({ ...await original<typeof import('node:fs/promises')>() }));
const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true }); });
describe('bounded reuse copy I/O', () => {
  it.each(['small', 'eof', 'replace'] as const)('handles %s reads without accepting partial or replaced data', async mode => {
    const root = await fs.mkdtemp(join(await fs.realpath(tmpdir()), 'campaign-small-io-')); roots.push(root);
    const path = join(root, 'cell.png'), bytes = Buffer.alloc(997, 17); await fs.writeFile(path, bytes);
    const open = fs.open; let reads = 0;
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      const handle = await open(...args), original = handle.read.bind(handle);
      if (args[0] === path) handle.read = (async (buffer: Buffer, offset: number, length: number, position: number) => {
        reads++;
        if (reads === 2 && mode === 'eof') return { bytesRead: 0, buffer };
        if (reads === 2 && mode === 'replace') { await fs.rename(path, join(root, 'original')); await fs.writeFile(path, bytes); }
        return original(buffer, offset, Math.min(7, length), position);
      }) as typeof handle.read;
      return handle;
    });
    if (mode === 'small') { expect(await read(path, bytes.length)).toEqual(bytes); expect(reads).toBe(Math.ceil(bytes.length / 7)); }
    else await expect(read(path, bytes.length)).rejects.toThrow('source-changed-during-read');
  });
  it('rejects an oversized cell before reading a byte', async () => {
    const root = await fs.mkdtemp(join(await fs.realpath(tmpdir()), 'campaign-cap-')); roots.push(root);
    const path = join(root, 'cell.png'); await fs.writeFile(path, Buffer.alloc(65));
    await expect(read(path, 64)).rejects.toThrow('byte-cap');
  });
});
