import { lstat, opendir } from 'node:fs/promises';
import { join } from 'node:path';
import { fold } from '../graphicsIntake/paths';
import { LIMITS, sha256 } from '../graphicsPack/contract';
import { noSymlinks, readBounded } from '../graphicsPack/files';
import { filename, parseJson, PROOF_LIMITS } from './contract';

interface Entry { name: string; size: number; identity: string }
export interface SourceSnapshot { root: string; entries: Entry[] }
async function identity(path: string, directory = false): Promise<{ size: number; identity: string }> {
  const info = await lstat(path, { bigint: true });
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1n)) throw new Error('link-or-special-file-refused');
  return { size: Number(info.size), identity: [info.dev, info.ino, info.mode, info.nlink, info.size, info.mtimeNs, info.ctimeNs].join(':') };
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
