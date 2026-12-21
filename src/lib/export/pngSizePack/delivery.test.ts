import { expect, it, vi } from 'vitest';
import { deliverDirectory, makeIntent, type Directory, type WritableFile } from './delivery';
import { hashBytes, type Outcome } from './contract';

async function intent() {
  const bytes = new Uint8Array([1, 2, 3]);
  const row: Outcome = { id: '0:0', sourceIndex: 0, targetIndex: 0, sourceName: 'x', target: { name: 'size', width: 1, height: 1 },
    state: 'ready', bytes, filename: 's01-x.png', hash: await hashBytes(bytes) };
  return makeIntent('generation', [row, { ...row, id: '0:1', filename: 's02-x.png' }]);
}
function filesystem(fail?: string) {
  let written = new Uint8Array(new ArrayBuffer(0)), created = false;
  const abort = vi.fn(async () => { written = new Uint8Array(new ArrayBuffer(0)); });
  const read = vi.fn(async () => written.buffer);
  const handle: WritableFile = {
    createWritable: async () => {
      if (fail === 'permission') throw new DOMException('permission', 'NotAllowedError');
      return {
        write: async bytes => { written = bytes.slice(); if (fail === 'write') throw new Error('write'); },
        close: async () => {
          if (fail === 'close') throw new Error('close');
          if (fail === 'quota') throw new DOMException('Injected quota refusal.', 'QuotaExceededError');
        }, abort,
      };
    },
    getFile: async () => {
      if (fail === 'read') throw new Error('read');
      if (fail === 'mismatch') written[0] = 9;
      return { size: fail === 'oversize' ? 2 ** 32 : written.length, arrayBuffer: read };
    },
  };
  const child: Directory = { async *values() {}, getDirectoryHandle: vi.fn(),
    getFileHandle: vi.fn(async (_name, options) => {
      if (options?.create) return handle;
      if (fail === 'existing-file') return handle;
      throw new DOMException('absent', 'NotFoundError');
    }),
  };
  const parent: Directory = { async *values() {}, getFileHandle: vi.fn(),
    getDirectoryHandle: vi.fn(async (_name, options) => {
      if (fail === 'existing-child' || created) return child;
      if (options?.create) { created = true; return child; }
      throw new DOMException('absent', 'NotFoundError');
    }),
  };
  return { parent, child, read, abort, writtenBytes: () => written.length };
}
it('binds selection hashes and fresh intent; saves only byte-verified outputs', async () => {
  const first = await intent(), second = await intent(); expect(first.id).not.toBe(second.id); expect(first.digest).not.toBe(second.digest);
  const fs = filesystem(); const result = await deliverDirectory(first, fs.parent, () => true, vi.fn());
  expect(result.files.map(f => f.state)).toEqual(['saved', 'saved']); expect(result.error).toBeUndefined();
  const repeat = await deliverDirectory(first, fs.parent, () => true, vi.fn()); expect(repeat.error).toBe('existing-entry');
});
it.each(['permission', 'write', 'close', 'read', 'mismatch', 'oversize'])('reports uncertain visible files on %s failure, leaves remaining files unwritten', async fail => {
  const fs = filesystem(fail), result = await deliverDirectory(await intent(), fs.parent, () => true, vi.fn());
  expect(result.files.map(f => f.state)).toEqual(['uncertain', 'unwritten']); expect(result.error).toBeTruthy();
  if (fail === 'oversize') expect(fs.read).not.toHaveBeenCalled();
});
it.each(['existing-child', 'existing-file'])('refuses %s without overwrite', async fail => {
  const fs = filesystem(fail), result = await deliverDirectory(await intent(), fs.parent, () => true, vi.fn());
  expect(result.files.every(f => f.state === 'unwritten')).toBe(true); expect(result.error).toBe('existing-entry');
});
it('retains saved status after Stop and refuses changed hashes', async () => {
  const fs = filesystem(); let active = true;
  const result = await deliverDirectory(await intent(), fs.parent, () => active, r => { if (r.files[0]?.state === 'saved') active = false; });
  expect(result.files.map(f => f.state)).toEqual(['saved', 'unwritten']); expect(result.error).toBe('stopped');
  const changed = await intent(); changed.files[0]!.bytes[0] = 8;
  expect((await deliverDirectory(changed, filesystem().parent, () => true, vi.fn())).error).toBe('output-changed');
});

it('aborts the refused file and gives the destination and byte count on export quota', async () => {
  const fs = filesystem('quota');
  const result = await deliverDirectory(await intent(), fs.parent, () => true, vi.fn());
  expect(fs.abort).toHaveBeenCalledOnce();
  expect(fs.writtenBytes()).toBe(0);
  expect(result.files.map(file => file.state)).toEqual(['uncertain', 'unwritten']);
  expect(result.error).toMatch(/this file was not exported\..*destination drive.*about 3 B needed/u);
});
