import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, opendir } from 'node:fs/promises';
import { join } from 'node:path';
import { fold } from '../graphicsIntake/paths';
import { LIMITS, sha256 } from '../graphicsPack/contract';
import { checkedOutput, noSymlinks, readBounded, type OutputFolder } from '../graphicsPack/files';
import { filename, parseJson, PROOF_LIMITS } from './contract';

interface Entry { name: string; size: number; identity: string }
export interface SourceSnapshot { root: string; entries: Entry[] }
const stamp = (info: BigIntStats): string => [info.dev, info.ino, info.mode, info.nlink, info.size, info.mtimeNs, info.ctimeNs].join(':');
async function identity(path: string, directory = false): Promise<{ size: number; identity: string }> {
  const info = await lstat(path, { bigint: true });
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1n)) throw new Error('link-or-special-file-refused');
  return { size: Number(info.size), identity: stamp(info) };
}
export async function sourceSnapshot(root: string): Promise<SourceSnapshot> {
  await noSymlinks(root);
  const before = await identity(root, true), entries: Entry[] = [], seen = new Set<string>();
  let total = 0;
  for await (const entry of await opendir(root)) {
    if (entries.length >= PROOF_LIMITS.items) throw new Error('source-count-limit');
    filename(entry.name);
    const key = fold(entry.name);
    if (seen.has(key)) throw new Error('case-or-unicode-name-collision');
    seen.add(key);
    const info = await identity(join(root, entry.name));
    if (info.size < 1 || info.size > LIMITS.sourceBytes || (total += info.size) > PROOF_LIMITS.totalBytes) throw new Error('source-byte-limit');
    entries.push({ name: entry.name, ...info });
  }
  if (!entries.length) throw new Error('empty-source-folder');
  if ((await identity(root, true)).identity !== before.identity) throw new Error('source-folder-changed');
  return { root: before.identity, entries: entries.sort((a, b) => a.name < b.name ? -1 : 1) };
}
export async function unchangedSources(root: string, before: SourceSnapshot): Promise<void> {
  if (JSON.stringify(await sourceSnapshot(root)) !== JSON.stringify(before)) throw new Error('source-set-changed');
}
export async function readJson(path: string): Promise<unknown> {
  return parseJson(new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(path, PROOF_LIMITS.jsonBytes)));
}
export async function readSource(root: string, name: string, expectedSha: string): Promise<Buffer> {
  filename(name);
  const bytes = await readBounded(join(root, name), LIMITS.sourceBytes);
  if (sha256(bytes) !== expectedSha) throw new Error('source-sha256-mismatch: ' + JSON.stringify(name));
  return bytes;
}

/** Only the declared flat files/subfolders may be present in a completed artifact. */
export async function inventory(root: string, files: string[], directories: string[] = []): Promise<void> {
  await noSymlinks(root); await identity(root, true);
  const expected = new Set([...files, ...directories]), seen = new Set<string>();
  for await (const entry of await opendir(root)) {
    if (!expected.has(entry.name) || seen.has(fold(entry.name))) throw new Error('unexpected-output-entry: ' + JSON.stringify(entry.name));
    await identity(join(root, entry.name), directories.includes(entry.name));
    seen.add(fold(entry.name));
  }
  if (seen.size !== expected.size) throw new Error('missing-output-entry');
}

/** Bounded chunks avoid retaining the complete base64 reviewer in memory. */
export async function hashChunks(chunks: AsyncIterable<string>, maximum: number): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of chunks) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > maximum) throw new Error('html-byte-limit');
    hash.update(chunk);
  }
  return { sha256: hash.digest('hex'), bytes };
}
export async function writeChunksExclusive(folder: OutputFolder, name: string, chunks: AsyncIterable<string>, maximum: number): Promise<void> {
  const file = await open(await checkedOutput(folder, name), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    let bytes = 0;
    for await (const chunk of chunks) {
      bytes += Buffer.byteLength(chunk);
      if (bytes > maximum) throw new Error('html-byte-limit');
      await file.writeFile(chunk);
    }
    await file.sync();
  } finally { await file.close(); }
}
export async function hashBoundedFile(path: string, maximum: number): Promise<{ sha256: string; bytes: number }> {
  await noSymlinks(path);
  const before = await identity(path);
  if (before.size < 1 || before.size > maximum) throw new Error('html-byte-limit');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (stamp(await file.stat({ bigint: true })) !== before.identity) throw new Error('html-changed-during-read');
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of file.createReadStream({ autoClose: false, highWaterMark: 65536 })) {
      bytes += chunk.length;
      if (bytes > maximum) throw new Error('html-byte-limit');
      hash.update(chunk);
    }
    if (bytes !== before.size || stamp(await file.stat({ bigint: true })) !== before.identity
      || (await identity(path)).identity !== before.identity) throw new Error('html-changed-during-read');
    return { sha256: hash.digest('hex'), bytes };
  } finally { await file.close(); }
}
