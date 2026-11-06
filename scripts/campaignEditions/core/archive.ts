import { constants } from 'node:fs';
import { lstat, open, type FileHandle } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { checkedOutput, noSymlinks, type OutputFolder } from '../../graphicsPack/files';
import { crc32 } from '../../graphicsPack/decode';
import { read } from './io';
import { CAPS, requireThat, sha256 } from './contract';
import type { ReleaseFile } from '../types';

export interface ZipRecord { bytes: number; sha256: string }
async function chunks(root: string, files: readonly ReleaseFile[], sink: (chunk: Buffer) => Promise<void>): Promise<ZipRecord> {
  requireThat(files.length > 0 && files.length <= 3 * CAPS.rows + 1
    && files.reduce((n, f) => n + f.bytes, 0) <= CAPS.publicBytes, 'zip-input-cap');
  let offset = 0; const central: Buffer[] = [], hash = createHash('sha256');
  const emit = async (bytes: Buffer): Promise<void> => { hash.update(bytes); await sink(bytes); offset += bytes.length; };
  for (const file of files) {
    const bytes = await read(join(root, file.path), file.kind === 'channel' ? CAPS.png : CAPS.pdf);
    requireThat(bytes.length === file.bytes && sha256(bytes) === file.sha256, 'zip-source-mismatch');
    const name = Buffer.from(file.path, 'ascii'), crc = crc32(bytes), local = Buffer.alloc(30 + name.length), directory = Buffer.alloc(46 + name.length);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(bytes.length, 18); local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(name.length, 26); name.copy(local, 30);
    directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x21, 14);
    directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(bytes.length, 20); directory.writeUInt32LE(bytes.length, 24); directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(offset, 42); name.copy(directory, 46); central.push(directory);
    await emit(local); await emit(bytes);
  }
  const centralStart = offset; for (const item of central) await emit(item);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(offset - centralStart, 12); end.writeUInt32LE(centralStart, 16); await emit(end);
  return { bytes: offset, sha256: hash.digest('hex') };
}
export async function createZip(folder: OutputFolder, files: readonly ReleaseFile[]): Promise<ZipRecord> {
  const path = await checkedOutput(folder, 'client.zip');
  const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    const result = await chunks(join(folder.path, 'public'), files, bytes => handle.writeFile(bytes));
    await handle.sync(); return result;
  } finally { await handle.close(); }
}
async function compare(handle: FileHandle, expected: Buffer, position: number): Promise<void> {
  const buffer = Buffer.alloc(Math.min(expected.length, 64 * 1024)); let offset = 0;
  while (offset < expected.length) {
    const size = Math.min(buffer.length, expected.length - offset);
    const { bytesRead } = await handle.read(buffer, 0, size, position + offset);
    requireThat(bytesRead > 0 && buffer.subarray(0, bytesRead).equals(expected.subarray(offset, offset + bytesRead)), 'zip-content-or-structure-mismatch');
    offset += bytesRead;
  }
}
/** Accept only the exact stored ZIP grammar we produce; no decompressor sees untrusted sizes. */
export async function verifyZip(root: string, files: readonly ReleaseFile[]): Promise<ZipRecord> {
  const path = join(root, 'client.zip'); await noSymlinks(path);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat({ bigint: true });
    const size = files.reduce((n, f) => n + f.bytes + 76 + 2 * Buffer.byteLength(f.path), 22);
    requireThat(before.isFile() && before.nlink === 1n && before.size === BigInt(size)
      && size <= CAPS.publicBytes + 1024 ** 2, 'zip-size-or-type-mismatch');
    let offset = 0;
    const result = await chunks(join(root, 'public'), files, async bytes => { await compare(handle, bytes, offset); offset += bytes.length; });
    requireThat(offset === size, 'zip-closure-mismatch');
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    for (const key of ['dev', 'ino', 'size', 'nlink', 'mtimeNs', 'ctimeNs'] as const) requireThat(before[key] === after[key] && after[key] === named[key], 'zip-changed-during-verification');
    return result;
  } finally { await handle.close(); }
}
