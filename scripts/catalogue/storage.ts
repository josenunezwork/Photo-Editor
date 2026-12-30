import { link, lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CatalogueUsageError } from './spec';

const WRITE_SYSCALLS = new Set(['mkdir', 'write', 'rename', 'link', 'unlink', 'copyfile', 'chmod', 'truncate', 'ftruncate']);

export const json = (value: unknown): string => JSON.stringify(value, null, 2) + '\n';
export const shellQuote = (value: string): string =>
  /^[A-Za-z0-9_./:@%+=,-]+$/u.test(value) ? value : "'" + value.split("'").join("'\\''") + "'";
export const message = (error: unknown): string => {
  if (error instanceof Error && 'code' in error) {
    const { code, path, syscall } = error as NodeJS.ErrnoException;
    if (typeof syscall === 'string') {
      const where = typeof path === 'string' && path ? ` "${path}"` : '';
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
        const action = code === 'EROFS' || WRITE_SYSCALLS.has(syscall) ? 'Cannot write to' : 'Cannot access';
        return `${action}${where} (${code === 'EROFS' ? 'read-only filesystem' : 'permission denied'}). Check permissions or choose a different path.`;
      }
      if (code === 'ENOSPC') {
        return `Not enough disk space while writing${where}. Free space or choose a different destination.`;
      }
    }
  }
  return error instanceof Error ? error.message : String(error);
};
export const inside = (root: string, path: string): boolean => path === root || (!relative(root, path).startsWith('..' + sep) && relative(root, path) !== '..' && !isAbsolute(relative(root, path)));
export function environmentError(error: unknown): boolean {
  return error instanceof CatalogueUsageError || (error as Error | null)?.name === 'BatchStoppedError' || error instanceof Error && 'code' in error && ['ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'EMFILE', 'ENFILE', 'EIO'].includes(String(error.code));
}
export async function assetPath(root: string, path: string): Promise<string> {
  const actual = await realpath(resolve(root, path));
  if (!inside(root, actual)) throw new Error('asset-outside-root: ' + path);
  return actual;
}
export async function outputPath(path: string): Promise<string> {
  try { return await realpath(path); }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    return resolve(await outputPath(dirname(path)), basename(path));
  }
}
export async function directory(path: string): Promise<void> {
  try { await mkdir(path); }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
    const info = await lstat(path);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new CatalogueUsageError('Unsafe output directory: ' + path);
  }
}
export async function atomic(root: string, name: string, value: unknown): Promise<void> {
  const path = join(root, name), pending = path + '.pending-' + randomUUID();
  try { const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink()) throw new CatalogueUsageError('Unsafe output file: ' + path); }
  catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }
  await writeFile(pending, typeof value === 'string' ? value : json(value), { flag: 'wx' });
  await rename(pending, path);
}
export async function candidate(root: string, path: string, bytes: Buffer): Promise<void> {
  if (!inside(root, path)) throw new CatalogueUsageError('Unsafe candidate path');
  const pending = path + '.pending-' + randomUUID();
  await writeFile(pending, bytes, { flag: 'wx', flush: true });
  try {
    // Uses link() rather than rename() so an existing immutable file is never overwritten.
    await link(pending, path);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || !(await readFile(path)).equals(bytes)) throw new CatalogueUsageError('Existing candidate differs; retain it and use a fresh --out: ' + path);
  } finally {
    await unlink(pending);
  }
}
