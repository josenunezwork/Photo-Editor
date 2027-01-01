/** The one place where what a person gives reaches a folder that a program reads: every desk, for a wish and for a program of one's own, lays photos and files beside them through here. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';

/** In bytes. Node copies every byte of a file also where it is told to share them; `cp -c` shares them, so that on one disk a film takes no room and no time. */
const LARGE = 32 * 1024 ** 2;
/** Lays a file in the place of what is there, also where nobody may write to that. */
export async function layOver(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  await rm(to, { force: true });
  if (process.platform === 'darwin' && (await stat(from)).size > LARGE) {
    await promisify(execFile)('/bin/cp', ['-c', from, to]);
    // A file that the person locked in the Finder comes locked, and could not be replaced the next time.
    await promisify(execFile)('/usr/bin/chflags', ['nouchg', to]);
  } else await copyFile(from, to, constants.COPYFILE_FICLONE);
}

/** `folder`: the one that programs know as `../given`. */
export async function handIn(path: string, folder: string): Promise<void> { await layOver(path, join(folder, basename(path))); }

const COUNTS = /\.(?:png|jpe?g|webp|tiff?|gif|bmp|avif|hei[cf]|ps[db]|csv|tsv|txt|json|md|py)$/iu;
/** A piece at a time: a file may be larger than the memory has room for. */
export async function printOf(path: string, signal?: AbortSignal): Promise<string> {
  const made = createHash('sha256');
  for await (const piece of createReadStream(path, { highWaterMark: 4 * 1024 * 1024, ...(signal ? { signal } : {}) })) made.update(piece as Buffer);
  return made.digest('hex');
}
/** 31 December 2026. An empty file can say that it has 100 TB, and a day goes by while that is read. Two GB let through every photo, a layered file of 24 megapixels with twenty full layers, and a list of ten million products; of a larger one its size and the time of its last change have to do. */
const MOST_READ = 2 * 1024 ** 3;
/** What tells one state of a given file from another. Of what is no picture, list or layered file, such as a film, not all is read for it: its size and the time of its last change say it. */
export async function markOf(path: string, signal?: AbortSignal): Promise<string> {
  const { mtimeMs, size } = await stat(path);
  if (COUNTS.test(path) && size <= MOST_READ) return printOf(path, signal);
  return `${size} ${mtimeMs}`;
}
