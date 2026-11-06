import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, statfs, unlink } from 'node:fs/promises';
import { dirname, join, parse, relative, resolve, sep } from 'node:path';

/** Every existing path component must be a real directory or regular file. */
export async function noSymlinks(path: string): Promise<string> {
  const absolute = resolve(path);
  const root = parse(absolute).root;
  let current = root;
  for (const part of absolute.slice(root.length).split(sep).filter(Boolean)) {
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error('symlink-refused: ' + current);
    if (current !== absolute && !info.isDirectory()) throw new Error('non-directory-parent');
  }
  return absolute;
}

export async function readBounded(path: string, maximum: number): Promise<Buffer> {
  const absolute = await noSymlinks(path);
  const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size < 1 || before.size > maximum) throw new Error('file-byte-limit-or-not-regular');
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error('file-changed-during-read');
      offset += bytesRead;
    }
    const after = await file.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
      throw new Error('file-changed-during-read');
    }
    return bytes;
  } finally { await file.close(); }
}

export interface OutputFolder { path: string; dev: number; ino: number }

export async function createOutput(path: string, reserveBytes: number): Promise<OutputFolder> {
  const absolute = resolve(path);
  await noSymlinks(dirname(absolute));
  const disk = await statfs(dirname(absolute));
  if (disk.bavail * disk.bsize < reserveBytes + 64 * 1024 ** 2) throw new Error('insufficient-free-disk');
  await mkdir(absolute, { mode: 0o700 });
  const info = await lstat(absolute);
  return { path: absolute, dev: info.dev, ino: info.ino };
}

export async function checkedOutput(folder: OutputFolder, name: string): Promise<string> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(name)) throw new Error('unsafe-output-name');
  await noSymlinks(folder.path);
  const info = await lstat(folder.path);
  if (!info.isDirectory() || info.dev !== folder.dev || info.ino !== folder.ino) throw new Error('output-folder-replaced');
  return join(folder.path, name);
}

export async function writeExclusive(folder: OutputFolder, name: string, bytes: string | Uint8Array): Promise<void> {
  const path = await checkedOutput(folder, name);
  const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  const owned = await file.stat();
  try { await file.writeFile(bytes); await file.sync(); }
  catch (error) {
    const current = await lstat(path).catch(() => null);
    if (current?.dev === owned.dev && current.ino === owned.ino) await unlink(path);
    throw error;
  } finally { await file.close(); }
}

export async function outputIdentity(path: string): Promise<OutputFolder> {
  const absolute = await noSymlinks(path);
  const info = await lstat(absolute);
  if (!info.isDirectory() || await realpath(absolute) !== absolute) throw new Error('invalid-output-folder');
  return { path: absolute, dev: info.dev, ino: info.ino };
}

export function sourcePath(manifestPath: string, assetPath: string): string {
  return resolve(dirname(manifestPath), assetPath);
}

export function assertOutsideOutput(output: string, source: string): void {
  const child = relative(resolve(output), source);
  if (child === '' || (!child.startsWith('..' + sep) && child !== '..' && !parse(child).root)) {
    throw new Error('source-inside-output');
  }
}
