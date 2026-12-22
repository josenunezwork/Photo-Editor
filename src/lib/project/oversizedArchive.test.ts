import { deflateSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { openOversizedArchive } from './oversizedArchive';

const text = (value: string) => new TextEncoder().encode(value);
const open = (bytes: Uint8Array) => openOversizedArchive(new Blob([bytes as Uint8Array<ArrayBuffer>]), 'test archive');
const pattern = (length: number) => Uint8Array.from({ length }, (_, index) => (index * 7919) >> 5);
const packed: Zippable = { 'a.txt': [text('hello '.repeat(5000)), { level: 6 }], 'b.bin': [pattern(300_000), { level: 0 }] };

/** Applies `change` to the central-directory record and the local header of `name`. */
function forge(archive: Uint8Array, name: string, change: (view: DataView, at: number, local: boolean) => void): Uint8Array {
  const bytes = archive.slice();
  const view = new DataView(bytes.buffer);
  for (let at = 0; at + 4 < bytes.byteLength; at += 1) {
    const signature = view.getUint32(at, true);
    if (signature !== 0x04034b50 && signature !== 0x02014b50) continue;
    const local = signature === 0x04034b50;
    const nameAt = at + (local ? 30 : 46);
    if (String.fromCharCode(...bytes.subarray(nameAt, nameAt + name.length)) === name) change(view, at, local);
  }
  return bytes;
}
const setSize = (size: number) => (view: DataView, at: number, local: boolean) => { view.setUint32(at + (local ? 22 : 24), size, true); };
const setCrc = (view: DataView, at: number, local: boolean) => { view.setUint32(at + (local ? 14 : 16), 1, true); };

describe('openOversizedArchive', () => {
  it('reads stored and deflated entries by stream, head and Blob', async () => {
    const archive = await open(zipSync(packed));
    for (const [name, [bytes]] of Object.entries(packed) as [string, [Uint8Array, unknown]][]) {
      const read: Uint8Array<ArrayBuffer>[] = [];
      for await (const chunk of archive.chunks(name)) read.push(chunk.slice());
      expect(new Uint8Array(await new Blob(read).arrayBuffer())).toEqual(bytes);
      expect(await archive.readHead(name, 10)).toEqual(bytes.slice(0, 10));
      expect(await archive.readHead(name, 1e9)).toEqual(bytes);
      const blob = await archive.blob(name, 'image/png');
      expect(blob.type).toBe('image/png');
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
    }
    await expect(archive.blob('missing', 'image/png')).rejects.toThrow('damaged');
  });

  it('refuses contents that do not match their CRC', async () => {
    for (const name of ['a.txt', 'b.bin']) {
      const archive = await open(forge(zipSync(packed), name, setCrc));
      await expect(archive.blob(name, 'image/png')).rejects.toThrow('damaged');
    }
  });

  it('refuses declared sizes that lie, in both directions', async () => {
    for (const size of [10, 29_999, 30_001, 1_000_000]) {
      const archive = await open(forge(zipSync(packed), 'a.txt', setSize(size)));
      await expect(archive.blob('a.txt', 'image/png')).rejects.toThrow('damaged');
    }
    await expect(open(forge(zipSync(packed), 'b.bin', setSize(299_999)))).rejects.toThrow('damaged');
  });

  it('refuses an entry that would unpack to over 512 MB more than it takes on disk', async () => {
    const bomb = forge(zipSync(packed), 'a.txt', setSize(600 * 1024 * 1024));
    await expect(open(bomb)).rejects.toMatchObject({ code: 'entry-expanded-limit' });
  });

  it('refuses entries that together would unpack to over 1 GB more than they take on disk', async () => {
    const names = ['a', 'b', 'c'];
    let bytes: Uint8Array = zipSync(Object.fromEntries(names.map((name) => [name, [text('x'.repeat(5000)), { level: 6 }]])) as Zippable);
    for (const name of names) bytes = forge(bytes, name, setSize(400 * 1024 * 1024));
    await expect(open(bytes)).rejects.toMatchObject({ code: 'total-expanded-limit' });
  });

  it('refuses more than 4,096 entries', async () => {
    const many = Object.fromEntries(Array.from({ length: 4_097 }, (_, index) => [index.toString(), new Uint8Array(0)]));
    await expect(open(zipSync(many, { level: 0 }))).rejects.toMatchObject({ code: 'entry-count-limit' });
  });

  it('refuses a central directory longer than 16 MB before reading it', async () => {
    const names = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [index.toString().padStart(60_000, 'n'), new Uint8Array(0)]));
    await expect(open(zipSync(names, { level: 0 }))).rejects.toThrow('damaged');
  });

  it('refuses an entry packed into far more bytes than it unpacks to, before reading it', async () => {
    const padded = forge(zipSync({ 'a.txt': [pattern(40_000), { level: 0 }] }), 'a.txt', (view, at, local) => {
      view.setUint16(at + (local ? 8 : 10), 8, true);
      view.setUint32(at + (local ? 22 : 24), 30_000, true);
    });
    await expect(open(padded)).rejects.toThrow('damaged');
  });

  it('stops soon after a deflate stream ends, however much follows it', async () => {
    // Declares 4 MB, ends at once, and is followed by 4 MB more.
    const size = 4 * 1024 * 1024;
    const body = new Uint8Array(size);
    body.set(deflateSync(text('hi')));
    let bytes: Uint8Array = zipSync({ 'a.bin': [body, { level: 0 }] });
    bytes = forge(bytes, 'a.bin', (view, at, local) => { view.setUint16(at + (local ? 8 : 10), 8, true); });
    const slice = vi.spyOn(Blob.prototype, 'slice');
    try {
      const archive = await open(bytes);
      await expect(archive.blob('a.bin', 'image/png')).rejects.toThrow('damaged');
      expect(slice.mock.calls.length).toBeLessThan(20);
    } finally { slice.mockRestore(); }
  });

  it('refuses two entries with one name', async () => {
    const bytes = zipSync({ aa: text('1'), ab: text('2') }, { level: 0 });
    const twice = forge(bytes, 'ab', (view, at, local) => { view.setUint8(at + (local ? 31 : 47), 97); });
    await expect(open(twice)).rejects.toThrow();
  });

  it('refuses a file cut short', async () => {
    const bytes = zipSync(packed);
    await expect(open(bytes.slice(0, -30))).rejects.toThrow();
    await expect(open(bytes.slice(0, 100))).rejects.toThrow();
  });
});
