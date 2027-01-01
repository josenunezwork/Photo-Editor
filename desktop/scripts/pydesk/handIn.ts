/** The one place where what a person gives reaches a folder that a program reads: every desk, for a wish and for a program of one's own, lays photos and files beside them through here. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, mkdir, open, readdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';

import { MOST_READ } from './deskLimits';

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

const HEAD = 256 * 1024;
/** Pixels of the largest picture or layered page in the folder, by what stands at the head of each. */
export async function largestIn(folder: string): Promise<number> {
  let most = 0;
  for (const name of await readdir(folder)) {
    const file = await open(join(folder, name), 'r');
    try {
      const head = Buffer.alloc(HEAD), { bytesRead } = await file.read(head, 0, HEAD, 0), isLayered = bytesRead >= 26 && head.toString('latin1', 0, 4) === '8BPS';
      const size = isLayered ? { width: head.readUInt32BE(18), height: head.readUInt32BE(14) } : parseImageMetadataDimensionsFromPrefix(head.subarray(0, bytesRead), (await file.stat()).size);
      if (size) most = Math.max(most, size.width * size.height);
    } catch { /* No picture, or a folder: it says nothing. */ } finally { await file.close(); }
  }
  return most;
}

const COUNTS = /\.(?:png|jpe?g|webp|tiff?|gif|bmp|avif|hei[cf]|ps[db]|csv|tsv|txt|json|md|py)$/iu;
/** A piece at a time: a file may be larger than the memory has room for. */
export async function printOf(path: string, signal?: AbortSignal): Promise<string> {
  const made = createHash('sha256');
  for await (const piece of createReadStream(path, { highWaterMark: 4 * 1024 * 1024, ...(signal ? { signal } : {}) })) made.update(piece as Buffer);
  return made.digest('hex');
}
/** What tells one state of a given file from another. Of what is no picture, list or layered file, such as a film, not all is read for it: its size and the time of its last change say it. */
export async function markOf(path: string, signal?: AbortSignal): Promise<string> {
  const { mtimeMs, size } = await stat(path);
  if (COUNTS.test(path) && size <= MOST_READ) return printOf(path, signal);
  return `${size} ${mtimeMs}`;
}
