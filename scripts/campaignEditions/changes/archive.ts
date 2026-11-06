import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, lstat } from 'node:fs/promises';
import { checkedOutput, noSymlinks, type OutputFolder } from '../../graphicsPack/files';
import { demand, hash, LIMITS, portable } from './contract';

export interface Member { path: string; sha256: string; bytes: number }
const table = new Uint32Array(256).map((_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value >>> 0;
});
function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ table[(value ^ byte) & 255];
  return (value ^ 0xffffffff) >>> 0;
}

/** A finite STORE archive has one unambiguous, replayable encoding and no extraction path. */
async function* chunks(members: readonly Member[], get: (member: Member) => Promise<Buffer>): AsyncGenerator<Buffer> {
  demand(members.length <= LIMITS.files + 3, 'zip-member-cap');
  const sorted = [...members].sort((a, b) => a.path < b.path ? -1 : 1);
  demand(new Set(sorted.map(member => member.path.toLowerCase())).size === members.length, 'duplicate-zip-path');
  let offset = 0;
  const directory: Buffer[] = [];
  for (const member of sorted) {
    portable(member.path);
    demand(member.bytes > 0 && member.bytes <= LIMITS.fileBytes && offset + member.bytes < LIMITS.zipBytes, 'zip-byte-cap');
    const bytes = await get(member);
    demand(bytes.length === member.bytes && hash(bytes) === member.sha256, 'zip-member-digest-changed');
    const name = Buffer.from(member.path, 'ascii'), crc = crc32(bytes);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x2821, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(bytes.length, 18); local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(name.length, 26); name.copy(local, 30);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x2821, 14); central.writeUInt32LE(crc, 16); central.writeUInt32LE(bytes.length, 20);
    central.writeUInt32LE(bytes.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42); name.copy(central, 46);
    directory.push(central); offset += local.length + bytes.length;
    yield local; yield bytes;
  }
  const start = offset;
  for (const entry of directory) { offset += entry.length; yield entry; }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(sorted.length, 8); end.writeUInt16LE(sorted.length, 10);
  end.writeUInt32LE(offset - start, 12); end.writeUInt32LE(start, 16);
  demand(offset + end.length <= LIMITS.zipBytes, 'zip-byte-cap');
  yield end;
}

export async function writeArchive(root: OutputFolder, members: readonly Member[], get: (member: Member) => Promise<Buffer>): Promise<Member> {
  const name = 'client-changes.zip', path = await checkedOutput(root, name);
  const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  const digest = createHash('sha256'); let bytes = 0;
  try {
    for await (const chunk of chunks(members, get)) {
      let offset = 0;
      while (offset < chunk.length) {
        const result = await handle.write(chunk, offset, chunk.length - offset, bytes + offset);
        demand(result.bytesWritten > 0, 'zip-write-failed'); offset += result.bytesWritten;
      }
      digest.update(chunk); bytes += chunk.length;
    }
    await handle.sync();
  } finally { await handle.close(); }
  return { path: name, sha256: digest.digest('hex'), bytes };
}

export async function verifyArchive(path: string, members: readonly Member[], get: (member: Member) => Promise<Buffer>): Promise<Member> {
  await noSymlinks(path);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const digest = createHash('sha256'); let position = 0;
  try {
    const before = await handle.stat({ bigint: true });
    demand(before.isFile() && before.nlink === 1n && before.size <= BigInt(LIMITS.zipBytes), 'unsafe-zip');
    for await (const expected of chunks(members, get)) {
      const actual = Buffer.alloc(expected.length); let offset = 0;
      while (offset < actual.length) {
        const result = await handle.read(actual, offset, actual.length - offset, position + offset);
        demand(result.bytesRead > 0, 'zip-truncated'); offset += result.bytesRead;
      }
      demand(actual.equals(expected), 'zip-replay-mismatch'); digest.update(actual); position += actual.length;
    }
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    demand(before.size === BigInt(position), 'zip-extra-bytes');
    for (const key of ['dev', 'ino', 'nlink', 'size', 'mtimeNs', 'ctimeNs'] as const) {
      demand(before[key] === after[key] && after[key] === named[key], 'zip-changed-during-read');
    }
    demand(!named.isSymbolicLink(), 'zip-path-replaced');
    return { path: 'client-changes.zip', sha256: digest.digest('hex'), bytes: position };
  } finally { await handle.close(); }
}
