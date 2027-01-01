/** What the app does with files that a program may have made. Such a file can be a link, a pipe that nobody writes to, or a thing to start under the name of a picture, and it can change while it is read. */
import { constants } from 'node:fs';
import { mkdir, open, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

const CHUNK = 8 * 1024 * 1024;
/** Opens no pipe that it would wait for, and on macOS (O_NOFOLLOW_ANY) nothing that a link leads to anywhere on the way: so a path begins at the real place of its folder. */
const CAREFULLY = constants.O_RDONLY | constants.O_NONBLOCK | (process.platform === 'darwin' ? 0x2000_0000 : constants.O_NOFOLLOW);

/** Copies the bytes of a plain file, and nothing else of it: what it was allowed to do does not come along. Null once it is there, or why it is not; then nothing is there. */
export async function takePlain(from: string, to: string, signal?: AbortSignal): Promise<string | null> {
  const file = await open(from, CAREFULLY).catch(() => null);
  if (!file) return 'it is no file that can be read';
  try {
    const seen = await file.stat();
    if (!seen.isFile()) return 'it is no plain file';
    await mkdir(dirname(to), { recursive: true });
    await rm(to, { force: true });
    const made = await open(to, 'wx', 0o644);
    try {
      const chunk = Buffer.allocUnsafe(Math.min(CHUNK, Math.max(1, seen.size)));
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
