import { lstat, opendir } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { noSymlinks } from '../graphicsPack/files';

export const MAX_ENTRIES = 4096;
export const MAX_TOTAL_BYTES = 512 * 1024 ** 2;
export const fold = (value: string): string => value.normalize('NFKC').toLowerCase();

export function localPath(value: string): string {
  if (!value || value.length > 4096 || /[\x00-\x1f\x7f\\:*?<>|]/u.test(value)
    || value.split('/').some(part => part === '..' || (part !== '' && part !== '.' && /[. ]$/u.test(part)))) {
    throw new Error('unsafe-local-path');
  }
  return resolve(value);
}

export function safeName(name: string): void {
  if (!name || name.length > 255 || name === '.' || name === '..'
    || !/^[\p{L}\p{N}\p{M}._() -]+$/u.test(name) || /[. ]$/u.test(name)) {
    throw new Error('unsafe-or-ambiguous-name: ' + JSON.stringify(name));
  }
}

export async function namesIn(root: string, validate = true): Promise<string[]> {
  const names: string[] = [];
  const seen = new Set<string>();
  const directory = await opendir(root);
  for await (const entry of directory) {
    if (names.length >= MAX_ENTRIES) throw new Error('directory-entry-limit');
    if (validate) safeName(entry.name);
    const key = fold(entry.name);
    if (validate && seen.has(key)) throw new Error('case-or-unicode-name-collision: ' + entry.name);
    seen.add(key); names.push(entry.name);
  }
  return names.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
}

export interface Entry { name: string; directory: boolean; size: number; identity: string }
export interface Snapshot { rootIdentity: string; entries: Entry[] }

async function identity(path: string): Promise<{ directory: boolean; size: number; identity: string }> {
  const info = await lstat(path, { bigint: true });
  if (info.isSymbolicLink() || (!info.isDirectory() && (!info.isFile() || info.nlink !== 1n))) {
    throw new Error('link-or-special-file-refused: ' + path);
  }
  return { directory: info.isDirectory(), size: Number(info.size),
    identity: [info.dev, info.ino, info.mode, info.nlink, info.size, info.mtimeNs, info.ctimeNs].join(':') };
}

/** Metadata surrounds the upstream audit and hashing so a changed checked set cannot be published. */
export async function snapshot(root: string): Promise<Snapshot> {
  await noSymlinks(root);
  const directory = await identity(root);
  if (!directory.directory) throw new Error('source-root-must-be-directory');
  const entries: Entry[] = [];
  for (const name of await namesIn(root)) entries.push({ name, ...await identity(join(root, name)) });
  return { rootIdentity: directory.identity, entries };
}

export async function unchanged(root: string, before: Snapshot): Promise<void> {
  if (JSON.stringify(await snapshot(root)) !== JSON.stringify(before)) throw new Error('source-tree-changed-during-preparation');
}

export async function outputPath(input: string, root: string): Promise<string> {
  const output = localPath(input);
  const child = relative(root, output);
  if (!child || (child !== '..' && !child.startsWith('..' + sep) && !child.startsWith(sep))) {
    throw new Error('output-must-be-outside-source-root');
  }
  safeName(basename(output));
  await noSymlinks(dirname(output));
  const source = await lstat(await noSymlinks(root));
  for (let parent = dirname(output);;) {
    const info = await lstat(parent);
    if (info.dev === source.dev && info.ino === source.ino) throw new Error('output-must-be-outside-source-root');
    const next = dirname(parent);
    if (next === parent) break;
    parent = next;
  }
  const outputName = fold(basename(output));
  // Destination parents are unbounded; stream names and close on the first collision.
  const directory = await opendir(dirname(output));
  for await (const entry of directory) {
    if (fold(entry.name) === outputName) throw new Error('output-exists-or-case-collides');
  }
  return output;
}
