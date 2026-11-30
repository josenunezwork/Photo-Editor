import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

export function safeToneDevPath(path: string): string {
  if (/holdout|heldout/iu.test(path)) throw new Error('Reserved evaluation data is outside this proof');
  const absolute = resolve(path);
  if (/holdout|heldout/iu.test(absolute)) throw new Error('Reserved evaluation data is outside this proof');
  return absolute;
}

export async function toneDevDirectory(path: string, expectedName: string): Promise<string> {
  const absolute = safeToneDevPath(path);
  if (basename(absolute) !== expectedName) throw new Error('Expected development directory ' + expectedName);
  const canonical = safeToneDevPath(await realpath(absolute));
  if (canonical !== absolute) throw new Error('Development directory must use its canonical path');
  return canonical;
}

export async function toneDevFile(folder: string, name: string): Promise<string> {
  if (basename(name) !== name) throw new Error('Expected a development filename');
  const path = safeToneDevPath(join(folder, name));
  if (!(await lstat(path)).isFile()) throw new Error('Development input must be a regular file');
  return path;
}

export async function toneDevImage(folder: string, name: string): Promise<string> {
  if (!/^images\/\d{6}\.png$/u.test(name)) throw new Error('Expected a numbered catalogue output');
  const images = await toneDevDirectory(join(folder, 'images'), 'images');
  return toneDevFile(images, basename(name));
}

export async function toneDevOutput(path: string): Promise<string> {
  const absolute = safeToneDevPath(path);
  const parent = dirname(absolute);
  if (safeToneDevPath(await realpath(parent)) !== parent) throw new Error('Output parent must use its canonical path');
  return absolute;
}
