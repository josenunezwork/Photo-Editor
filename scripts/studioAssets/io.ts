import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256 } from '../graphicsPack/contract';
import { noSymlinks, outputIdentity, type OutputFolder } from '../graphicsPack/files';
import { namesIn } from '../graphicsIntake/paths';

export async function fileIdentity(path: string): Promise<string> {
  await noSymlinks(path);
  const stat = await lstat(path, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n) throw new Error('regular-single-link-file-required');
  return [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

/** Nonblocking opens keep a concurrent special-file replacement from hanging the reader. */
export async function readFile(path: string, maximum: number, expected?: string): Promise<Buffer> {
  const identity = await fileIdentity(path);
  if (expected !== undefined && identity !== expected) throw new Error('file-identity-changed');
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || stat.size < 1n || stat.size > BigInt(maximum)
      || [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(':') !== identity) throw new Error('file-size-type-or-identity-refused');
    const bytes = Buffer.alloc(Number(stat.size));
    for (let offset = 0; offset < bytes.length;) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!result.bytesRead) throw new Error('file-changed-during-read');
      offset += result.bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    if ([after.dev, after.ino, after.mode, after.nlink, after.size, after.mtimeNs, after.ctimeNs].join(':') !== identity
      || await fileIdentity(path) !== identity) throw new Error('file-changed-during-read');
    return bytes;
  } finally { await handle.close(); }
}

export interface Digest { file: string; bytes: number; sha256: string }
export const digest = (file: string, bytes: Uint8Array | string): Digest => ({ file, bytes: Buffer.byteLength(bytes), sha256: sha256(bytes) });

export async function inventory(root: OutputFolder, expected: Digest[], marker = false): Promise<void> {
  const current = await outputIdentity(root.path);
  if (current.dev !== root.dev || current.ino !== root.ino) throw new Error('output-folder-replaced');
  const wanted = [...expected.map(item => item.file), ...(marker ? ['COMPLETE.json'] : [])].sort();
  const actual: string[] = [];
  for (const name of await namesIn(root.path)) {
    const path = join(root.path, name), stat = await lstat(path);
    if (name === 'deliverables' || name === 'proof') {
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('invalid-output-subfolder');
      await noSymlinks(path);
      for (const child of await namesIn(path)) {
        await fileIdentity(join(path, child)); actual.push(`${name}/${child}`);
      }
    } else { await fileIdentity(path); actual.push(name); }
  }
  if (JSON.stringify(actual.sort()) !== JSON.stringify(wanted)) throw new Error('unexpected-or-missing-output');
  for (const item of expected) {
    const bytes = await readFile(join(root.path, item.file), item.bytes);
    if (bytes.length !== item.bytes || sha256(bytes) !== item.sha256) throw new Error('output-digest-mismatch: ' + item.file);
  }
}
