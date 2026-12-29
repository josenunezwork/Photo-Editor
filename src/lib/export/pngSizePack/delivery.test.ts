import { expect, it, vi } from 'vitest';
import { deliverDirectory, makeIntent, streamPackToDirectory, type Directory, type WritableFile } from './delivery';
import { hashBytes, type Outcome } from './contract';
import type { PackWorker } from './session';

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

it('streams more copies to a folder than fit in 64 MB in memory, verifying each file and freeing bytes immediately', async () => {
  const savedFiles = new Map<string, Uint8Array>();
  const child: Directory = {
    async *values() {},
    getDirectoryHandle: vi.fn(),
    getFileHandle: vi.fn(async (name, options) => {
      if (!options?.create) {
        if (savedFiles.has(name)) return {} as WritableFile;
        throw new DOMException('absent', 'NotFoundError');
      }
      let buf = new Uint8Array(new ArrayBuffer(0));
      return {
        createWritable: async () => ({
          write: async (bytes: Uint8Array<ArrayBuffer>) => { buf = bytes.slice(); },
          close: async () => { savedFiles.set(name, buf); },
          abort: async () => { savedFiles.delete(name); },
        }),
        getFile: async () => {
          const data = savedFiles.get(name) ?? new Uint8Array(new ArrayBuffer(0));
          return { size: data.length, arrayBuffer: async () => data.buffer as ArrayBuffer };
        },
      };
    }),
  };
  let created = false;
  const parent: Directory = {
    async *values() {},
    getFileHandle: vi.fn(),
    getDirectoryHandle: vi.fn(async (_name, options) => {
      if (created) return child;
      if (options?.create) { created = true; return child; }
      throw new DOMException('absent', 'NotFoundError');
    }),
  };
  const files = Array.from({ length: 10 }, (_, i) => new File([`photo-${i}`], `photo-${i}.png`));
  const targets = [{ name: 'Full HD', width: 1920, height: 1080 }];
  const outcomes: Outcome[] = [];
  const createWorker = (): PackWorker => {
    const worker: PackWorker = {
      onmessage: null,
      onerror: null,
      terminate: vi.fn(),
      postMessage(req) {
        void (async () => {
          const bytes = new Uint8Array([1, 2, 3, req.files[0]!.name.length]);
          const hash = await hashBytes(bytes);
          worker.onmessage?.({
            data: {
              generation: req.generation,
              outcome: {
                id: '0:0', sourceIndex: 0, targetIndex: 0, sourceName: req.files[0]!.name, target: req.targets[0]!,
                state: 'ready', sourceHash: hash, hash, filename: 'placeholder.png', bytes,
              },
            },
          } as MessageEvent);
          worker.onmessage?.({ data: { generation: req.generation, done: true } } as MessageEvent);
        })();
      },
    };
    return worker;
  };
  const receipt = await streamPackToDirectory({
    files, targets, parent, createWorker, isLive: () => true,
    onOutcome: outcome => outcomes.push(outcome),
    onReceipt: () => {},
  });
  expect(receipt.error).toBeUndefined();
  expect(receipt.files).toHaveLength(10);
  expect(receipt.files.every(file => file.state === 'saved')).toBe(true);
  expect(savedFiles.size).toBe(10);
  expect(outcomes).toHaveLength(10);
  // Every emitted outcome dropped its pixel buffer after verified disk write.
  expect(outcomes.every(row => row.state === 'ready' && row.bytes === undefined && row.byteLength === 4)).toBe(true);
  expect(outcomes.map(row => row.id)).toEqual(Array.from({ length: 10 }, (_, i) => `${i}:0`));
});
