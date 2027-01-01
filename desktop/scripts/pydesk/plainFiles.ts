/** What the app does with files that a program may have made. Such a file can be a link, a pipe that nobody writes to, or a thing to start under the name of a picture, and it can change while it is read. */
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdir, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Letters that end a line, turn the way it is read or steer a terminal. */
const UNFIT = /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/gu;
/** As a name is told: on one line, whatever is in it. */
export const toldName = (name: string): string => name.replace(UNFIT, '?').slice(0, 120);

const CHUNK = 8 * 1024 * 1024;
/** Opens no pipe that it would wait for, and on macOS (O_NOFOLLOW_ANY) nothing that a link leads to anywhere on the way: so a path begins at the real place of its folder. */
const CAREFULLY = constants.O_RDONLY | constants.O_NONBLOCK | (process.platform === 'darwin' ? 0x2000_0000 : constants.O_NOFOLLOW);

/** Copies the bytes of a plain file, and nothing else of it: what it was allowed to do does not come along. `most`: so many bytes at most. Null once it is there, or why it is not; then nothing is there. */
export async function takePlain(from: string, to: string, { most = Infinity, signal }: { readonly most?: number; readonly signal?: AbortSignal | undefined } = {}): Promise<string | null> {
  const file = await open(from, CAREFULLY).catch(() => null);
  if (!file) return 'it is no file that can be read';
  try {
    const seen = await file.stat();
    if (!seen.isFile()) return 'it is no plain file';
    if (!seen.size) return 'it is empty';
    if (seen.size > most) return `it has ${Math.ceil(seen.size / 1024 ** 2)} MB, and ${Math.floor(most / 1024 ** 2)} MB is the most`;
    await mkdir(dirname(to), { recursive: true });
    await rm(to, { force: true });
    const made = await open(to, 'wx', 0o644);
    try {
      const chunk = Buffer.allocUnsafe(Math.min(CHUNK, seen.size));
      // No further than it reached at first: a program that still runs could make it longer for ever.
      for (let at = 0; at < seen.size;) {
        signal?.throwIfAborted();
        const { bytesRead } = await file.read(chunk, 0, Math.min(chunk.length, seen.size - at), at);
        if (!bytesRead) break;
        await made.writeFile(chunk.subarray(0, bytesRead));
        at += bytesRead;
      }
      return null;
    } catch (error) { await rm(to, { force: true }); throw error; } finally { await made.close(); }
  } finally { await file.close(); }
}

/** Takes a folder of a program away, whatever it did to keep its files: marked them as not to be changed, or shut a folder. Neither command follows a link that lies in there. */
export async function removeLeft(folder: string): Promise<void> {
  try { await rm(folder, { recursive: true, force: true }); return; } catch { /* Some of it is shut: it is opened below. */ }
  const run = (command: string, ...args: readonly string[]): Promise<void> => new Promise((done) => { execFile(command, [...args, folder], () => { done(); }); });
  await run('/usr/bin/chflags', '-R', '0');
  await run('/bin/chmod', '-R', '-N');
  await run('/bin/chmod', '-R', 'u+rwX');
  await run('/usr/bin/chflags', '-R', '0');
  // What still does not go is moved out of the way: the folder itself no program can shut.
  await rm(folder, { recursive: true, force: true }).catch(async () => { await rename(folder, join(await mkdtemp(join(dirname(folder), 'left-')), 'work')); });
}
