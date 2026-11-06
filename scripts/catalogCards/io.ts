import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { noSymlinks, writeExclusive, type OutputFolder } from '../graphicsPack/files';
import { sha256 } from '../graphicsPack/contract';
import { snapshot, unchanged, type Snapshot } from '../graphicsIntake/paths';
import { CAPS, json, requireThat, type FileRecord, type RootIdentity } from './contract';

/** Descriptor and pathname identities surround reads; directory snapshots fence each whole pass. */
export async function read(path: string, cap = CAPS.fileBytes): Promise<Buffer> {
  await noSymlinks(path);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat({ bigint: true });
    requireThat(before.isFile() && before.nlink === 1n && before.size <= BigInt(cap), 'unsafe-file-or-byte-cap');
    const bytes = Buffer.alloc(Number(before.size));
    let offset = 0;
    while (offset < bytes.length) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset);
      requireThat(result.bytesRead > 0, 'source-changed-during-read'); offset += result.bytesRead;
    }
    const after = await handle.stat({ bigint: true }), named = await lstat(path, { bigint: true });
    for (const key of ['dev', 'ino', 'size', 'nlink', 'mtimeNs', 'ctimeNs'] as const) {
      requireThat(before[key] === after[key] && after[key] === named[key], 'source-changed-during-read');
    }
    requireThat(!named.isSymbolicLink(), 'source-changed-during-read');
    return bytes;
  } finally { await handle.close(); }
}
export function checkFlatBudget(state: Snapshot, aggregateCap: number): void {
  requireThat(state.entries.length <= CAPS.entries && state.entries.every(e => !e.directory), 'flat-directory-or-entry-cap');
  requireThat(state.entries.every(e => e.size <= CAPS.fileBytes)
    && state.entries.reduce((n, e) => n + e.size, 0) <= aggregateCap, 'aggregate-or-file-byte-cap');
}
export async function flat(root: string, aggregateCap: number = CAPS.evidenceBytes): Promise<Snapshot> {
  const state = await snapshot(root);
  checkFlatBudget(state, aggregateCap);
  return state;
}
export async function originalIdentity(root: string, names?: string[]): Promise<RootIdentity> {
  const state = await flat(root);
  const stable = (identity: string): string => identity.split(':').slice(0, 2).join(':');
  return { root: stable(state.rootIdentity), files: state.entries.filter(e => !names || names.includes(e.name)).map(e => ({ name: e.name, identity: stable(e.identity) })) };
}
export async function inventory(root: string, copy?: OutputFolder, names?: string[]): Promise<FileRecord[]> {
  const before = await flat(root), files: FileRecord[] = [];
  for (const entry of before.entries) {
    if (names && !names.includes(entry.name)) continue;
    const bytes = await read(join(root, entry.name));
    files.push({ name: entry.name, bytes: bytes.length, sha256: sha256(bytes) });
    if (copy) {
      // Exclusive publication accepts a narrower ASCII name grammar than input inspection.
      requireThat(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(entry.name), 'snapshot-name-must-be-safe-ASCII');
      await writeExclusive(copy, entry.name, bytes);
    }
  }
  await unchanged(root, before);
  return files;
}
export async function exactFiles(root: string, expected: string[]): Promise<void> {
  const actual = await snapshot(root);
  requireThat(json(actual.entries.map(e => e.name)) === json([...expected].sort()), 'unexpected-or-missing-output-files');
}
export async function assertBytes(path: string, expected: string | Uint8Array): Promise<void> {
  const bytes = typeof expected === 'string' ? Buffer.from(expected) : Buffer.from(expected);
  requireThat((await read(path, Math.max(CAPS.jsonBytes, bytes.length))).equals(bytes), 'reconstructed-bytes-mismatch: ' + path);
}
