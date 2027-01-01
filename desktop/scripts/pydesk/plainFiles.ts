/** What the app does with files that a program may have made. Such a file can be a link, a pipe that nobody writes to, or a thing to start under the name of a picture, and it can change while it is read. */
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdir, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Letters that end a line, turn the way it is read or steer a terminal. */
const UNFIT = /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/gu;
/** As a name is told: on one line, whatever is in it. */
const toldName = (name: string): string => name.replace(UNFIT, '?').slice(0, 120);

const PICTURE = /\.(?:png|jpe?g|webp|tiff?|gif|bmp|avif|hei[cf]|ps[db])$/iu, WORDS = /\.(?:csv|tsv|txt|json|md)$/iu;
/** How the files of each kind of picture begin, a byte for a letter. */
const BEGINS = [/^\u0089PNG\r\n\u001a\n/u, /^\u00ff\u00d8\u00ff/u, /^RIFF[^]{4}WEBP/u, /^(?:II[*+]\0|MM\0[*+])/u, /^GIF8[79]a/u, /^BM/u, /^[^]{4}ftyp(?:avif|avis|hei[cfmsx]|mif1|msf1)/u, /^8BPS\0[\u0001\u0002]/u];
/** Plain text, in whatever letters, has none of these bytes. */
const isText = (bytes: Uint8Array): boolean => bytes.every((byte) => byte >= 32 && byte !== 127 || byte === 9 || byte === 10 || byte === 13);
const isPicture = (bytes: Buffer): boolean => { const head = bytes.toString('latin1', 0, 16); return BEGINS.some((sign) => sign.test(head)); };
/** Whether its name lets a file of a program go to the person at all. What is in it has to agree (`forPerson`). */
export const isNamedForPerson = (name: string): boolean => name.search(UNFIT) < 0 && (PICTURE.test(name) || WORDS.test(name));
/** What stayed in the folder of the request, on one line. */
export const saidStayed = (stayed: readonly string[], work: string): string => `Not handed over, for only pictures, layered files and plain tables or texts are, and left in its folder: ${stayed.slice(0, 5).join('; ')}${stayed.length > 5 ? `; and ${stayed.length - 5} more` : ''}. In ${work}`;
export const stayedFor = (name: string, why: string): string => `${toldName(name)} (${why})`;

const CHUNK = 8 * 1024 * 1024;
/** Opens no pipe that it would wait for, and on macOS (O_NOFOLLOW_ANY) nothing that a link leads to anywhere on the way: so a path begins at the real place of its folder. */
const CAREFULLY = constants.O_RDONLY | constants.O_NONBLOCK | (process.platform === 'darwin' ? 0x2000_0000 : constants.O_NOFOLLOW);

/** Copies the bytes of a plain file, and nothing else of it: what it was allowed to do does not come along. `forPerson`: only a picture, a layered file or plain text, known by its name and by what is in it. Null once it is there, or why it is not; then nothing is there. */
export async function takePlain(from: string, to: string, { forPerson = false, signal }: { readonly forPerson?: boolean; readonly signal?: AbortSignal | undefined } = {}): Promise<string | null> {
  if (forPerson && !isNamedForPerson(from.slice(from.lastIndexOf('/') + 1))) return 'its name is not that of a picture, a layered file or a plain text';
  const file = await open(from, CAREFULLY).catch(() => null);
  if (!file) return 'it is no file that can be read';
  try {
    const seen = await file.stat();
    if (!seen.isFile()) return 'it is no plain file';
    if (forPerson && !seen.size) return 'it is empty';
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
        const bytes = chunk.subarray(0, bytesRead);
        if (forPerson && !(WORDS.test(from) ? isText(bytes) : at > 0 || isPicture(bytes))) { await rm(to, { force: true }); return WORDS.test(from) ? 'it is no plain text' : 'it is no picture and no layered file'; }
        await made.writeFile(bytes);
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
