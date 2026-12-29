/**
 * The folder that holds safety copies of projects, on the person's own disk:
 *
 *   Project Copies/safety-copies.json        our mark: only a folder that holds it is written into
 *   Project Copies/Projects/<copy id>.json   one project: its archive manifest, and which file holds each photo
 *   Project Copies/Photos/<sha256>.<ending>  one photo; the same photo in two projects is one file
 *   Project Copies/Own Things/              what belongs to no project (`ownThingsFolder.ts`)
 *
 * Several devices may use one folder. Each writes project files of its own and never one of another device.
 *
 * `createWritable` writes into a file beside the old one and swaps it in on `close`, so a stop in the middle leaves the
 * old copy as it was. A project's file is written last and names only photos that are already whole.
 */
import { isRecord } from '@/lib/guards';
import { parseProjectArchiveManifest, type ProjectArchiveManifest } from '@/lib/project/projectArchive';
import type { ProjectArchiveUnread } from '@/lib/project/projectArchiveDetails';

export const SAFETY_COPIES_FOLDER = 'Project Copies';
const OUR_FOLDER_NAME = /^Project Copies(?: \d+)?$/iu;
const MARK_FILE = 'safety-copies.json';
const MARK_FORMAT = 'gates-safety-copies';
const PROJECTS = 'Projects';
const PHOTOS = 'Photos';
const FORMAT = 'gates-project-copy';
const VERSION = 1;
const MARK = JSON.stringify({ format: MARK_FORMAT, version: VERSION });
const COPY_ID = /^[A-Za-z0-9_-]{1,128}$/u;
const PHOTO_FILE = /^[0-9a-f]{64}(?:\.[a-z0-9]{1,12})?$/u;

/** One photo's file in the folder. `key` says which state of the photo it is, so an unchanged photo is not read again. */
export interface SafetyCopyPhoto {
  readonly file: string;
  readonly bytes: number;
  readonly key: string;
  readonly entry: string;
  /** The files of its earlier states, oldest first: ids are new on every computer, so this is how a photo is known again. */
  readonly past?: readonly string[];
}

/** The copy a project was brought back from, or went on from, and which write of it. */
export interface CopyOrigin { readonly copyId: string; readonly writeId: string }

export interface SafetyCopy {
  readonly id: string;
  /** The device that writes this file. No other one does. */
  readonly deviceId: string;
  readonly cameFrom?: CopyOrigin;
  /** New with every write, so a device sees when another one wrote last. */
  readonly writeId: string;
  readonly projectId: string;
  readonly copiedAt: number;
  /** Hashes of the project's earlier contents, over all computers (`copyContent.ts`). Absent in copies made before 29 December 2026. */
  readonly past?: readonly string[];
  readonly manifest: ProjectArchiveManifest;
  readonly unread: ProjectArchiveUnread;
  /** By the photo's id in the manifest. */
  readonly photos: Readonly<Record<string, SafetyCopyPhoto>>;
}

/**
 * What was read in the folder and found whole, by file name: the file's size and date then. While they stay the same, the
 * file is not read again. It is this device's own memory of one folder.
 */
export type SeenFiles = Map<string, string>;
const factsOf = (file: File, writeId = ''): string => `${file.size.toString()}:${file.lastModified.toString()}:${writeId}`;

export interface SafetyCopyFolder {
  readonly root: FileSystemDirectoryHandle;
  readonly projects: FileSystemDirectoryHandle;
  readonly photos: FileSystemDirectoryHandle;
  /** Ends every wait for the folder at once. */
  readonly signal?: AbortSignal | undefined;
}

/** The folder's drive said nothing at all: it sleeps, was pulled out, or its network is away. */
export class FolderSilentError extends Error { override readonly name = 'FolderSilentError'; }
const ANSWER_MS = 8_000;
const SLOWEST_BYTES_PER_MS = 1_000;

/**
 * Every request to the folder goes through here, because one to a drive that went away may never be answered, and whoever
 * waits for it holds the lock. `bytes` is what the request has to move.
 */
export function answered<T>(work: Promise<T>, signal?: AbortSignal, bytes = 0): Promise<T> {
  return new Promise((resolve, reject) => {
    const end = (settle: () => void) => { clearTimeout(timer); signal?.removeEventListener('abort', stop); settle(); };
    const stop = () => end(() => reject(signal!.reason as Error));
    const timer = setTimeout(() => end(() => reject(new FolderSilentError('The folder does not answer.'))), ANSWER_MS + bytes / SLOWEST_BYTES_PER_MS);
    work.then(value => end(() => resolve(value)), (error: unknown) => end(() => reject(error as Error)));
    if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  });
}

/** Whether an error is about the whole folder or the end of the work, and not about one file. */
const isAboutAll = (error: unknown, signal?: AbortSignal): boolean => signal?.aborted === true || error instanceof FolderSilentError;

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function isNotFound(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === 'NotFoundError';
}

const isOtherKind = (error: unknown): boolean => (error as { name?: unknown } | null)?.name === 'TypeMismatchError';

export const subfolder = (parent: FileSystemDirectoryHandle, name: string, signal?: AbortSignal, create = false): Promise<FileSystemDirectoryHandle> =>
  answered(parent.getDirectoryHandle(name, { create }), signal);

async function existingFolder(parent: FileSystemDirectoryHandle, signal?: AbortSignal): Promise<SafetyCopyFolder | null> {
  try {
    return { root: parent, projects: await subfolder(parent, PROJECTS, signal), photos: await subfolder(parent, PHOTOS, signal), signal };
  } catch (error) {
    if (isNotFound(error) || isOtherKind(error)) return null;
    throw error;
  }
}

/** `cut`: only the beginning of our mark. `foreign`: the person's own file under that name, which is never written over. */
async function readMark(directory: FileSystemDirectoryHandle, signal?: AbortSignal): Promise<'ours' | 'cut' | 'missing' | 'foreign'> {
  try {
    const file = await fileIn(directory, MARK_FILE, signal);
    if (!file) return 'missing';
    if (file.size >= 4096) return 'foreign';
    const text = await answered(file.text(), signal);
    if (text !== MARK && MARK.startsWith(text)) return 'cut';
    const mark: unknown = JSON.parse(text);
    return isRecord(mark) && mark.format === MARK_FORMAT ? 'ours' : 'foreign';
  } catch (error) {
    if (error instanceof SyntaxError || isOtherKind(error)) return 'foreign';
    throw error;
  }
}

/** Our folder whose mark was lost or cut: the rest of the mark is there, or a whole copy that only this app writes. */
async function isOursWithoutMark(directory: FileSystemDirectoryHandle, signal?: AbortSignal): Promise<boolean> {
  const folder = await existingFolder(directory, signal);
  if (!folder) return false;
  if (await readMark(directory, signal) === 'cut') return true;
  for (const id of await safetyCopyIds(folder)) if (isWholeCopy(await readSafetyCopy(folder, id))) return true;
  return false;
}

/** The picked folder itself, or the first `Project Copies` in it, that `isOurs` accepts. */
async function ourFolderIn(
  picked: FileSystemDirectoryHandle, isOurs: (directory: FileSystemDirectoryHandle) => Promise<boolean>, signal?: AbortSignal,
): Promise<FileSystemDirectoryHandle | null> {
  if (await isOurs(picked)) return picked;
  const names = [...await fileNamesIn(picked, signal)].filter(name => OUR_FOLDER_NAME.test(name));
  for (const name of names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    try {
      const directory = await subfolder(picked, name, signal);
      if (await isOurs(directory)) return directory;
    } catch (error) {
      if (!isOtherKind(error) && !isNotFound(error)) throw error;
    }
  }
  return null;
}

const markedFolderIn = (picked: FileSystemDirectoryHandle, signal?: AbortSignal) =>
  ourFolderIn(picked, async directory => await readMark(directory, signal) === 'ours', signal);
const unmarkedFolderIn = (picked: FileSystemDirectoryHandle, signal?: AbortSignal) =>
  ourFolderIn(picked, directory => isOursWithoutMark(directory, signal), signal);

/** The copies in a folder the person picked, only to read them. */
export async function findSafetyCopyFolder(picked: FileSystemDirectoryHandle): Promise<SafetyCopyFolder | null> {
  const root = await markedFolderIn(picked) ?? await unmarkedFolderIn(picked);
  return root && existingFolder(root);
}

/**
 * The folder to copy into. One of ours that lost its mark stays in use, so its copies are not left behind for a second
 * folder, and gets the mark again (`mended`) unless a file of the person's own has that name. Where there is none, a new
 * one is made under a name that is free.
 */
export async function openSafetyCopyFolder(
  picked: FileSystemDirectoryHandle, readMe: string, signal?: AbortSignal,
): Promise<SafetyCopyFolder & { readonly mended: boolean }> {
  let root = await markedFolderIn(picked, signal);
  const unmarked = root ? null : await unmarkedFolderIn(picked, signal);
  const mended = unmarked !== null && await readMark(unmarked, signal) !== 'foreign';
  if (mended) await writeMark(unmarked, signal);
  root ??= unmarked ?? await makeOurFolder(picked, readMe, signal);
  return { root, projects: await subfolder(root, PROJECTS, signal, true), photos: await subfolder(root, PHOTOS, signal, true), signal, mended };
}

const writeMark = (root: FileSystemDirectoryHandle, signal?: AbortSignal): Promise<void> =>
  writeWhole(root, MARK_FILE, new TextEncoder().encode(MARK), signal);

/** A stop at the very first write leaves nothing but the beginning of our mark. That folder is used, not left beside a second one. */
async function wasOnlyStarted(directory: FileSystemDirectoryHandle, signal?: AbortSignal): Promise<boolean> {
  const inside = [...await fileNamesIn(directory, signal)].filter(name => !name.endsWith('.crswap'));
  return inside.length === 1 && inside[0] === MARK_FILE && await readMark(directory, signal) === 'cut';
}

async function makeOurFolder(picked: FileSystemDirectoryHandle, readMe: string, signal?: AbortSignal): Promise<FileSystemDirectoryHandle> {
  for (let count = 1; ; count += 1) {
    const name = count === 1 ? SAFETY_COPIES_FOLDER : `${SAFETY_COPIES_FOLDER} ${count.toString()}`;
    // Asked by name, not looked up in a list: on most disks `project copies` is the same folder.
    const free = await subfolder(picked, name, signal).then(there => wasOnlyStarted(there, signal), (error: unknown) => {
      if (isNotFound(error)) return true;
      if (isOtherKind(error)) return false;
      throw error;
    });
    if (!free) continue;
    const root = await subfolder(picked, name, signal, true);
    if ((await fileNamesIn(root, signal)).size > 0 && !await wasOnlyStarted(root, signal)) continue;
    await writeMark(root, signal);
    await writeWhole(root, 'Read Me.txt', new TextEncoder().encode(readMe), signal);
    return root;
  }
}

export async function fileNamesIn(directory: FileSystemDirectoryHandle, signal?: AbortSignal): Promise<Set<string>> {
  const names = new Set<string>();
  const list = directory.keys()[Symbol.asyncIterator]();
  for (let next = await answered(list.next(), signal); !next.done; next = await answered(list.next(), signal)) names.add(next.value);
  return names;
}

export async function fileIn(directory: FileSystemDirectoryHandle, name: string, signal?: AbortSignal): Promise<File | null> {
  try {
    return await answered(directory.getFileHandle(name).then(handle => handle.getFile()), signal);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

export async function writeWhole(directory: FileSystemDirectoryHandle, name: string, bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
  const before = await fileIn(directory, name, signal);
  const handle = await answered(directory.getFileHandle(name, { create: true }), signal);
  try {
    if (!handle.createWritable) throw new Error('This browser cannot write into the folder.');
    const writer = await answered(handle.createWritable(), signal);
    try {
      await answered(writer.write(bytes as Uint8Array<ArrayBuffer>), signal, bytes.byteLength);
      // After a Stop nothing is swapped in any more: another window may already be writing the same file.
      signal?.throwIfAborted();
      await answered(writer.close(), signal, bytes.byteLength);
    } catch (error) {
      void writer.abort?.().catch(() => undefined);
      throw error;
    }
    if ((await answered(handle.getFile(), signal)).size !== bytes.byteLength) throw new Error('The file in the folder is not whole.');
  } catch (error) {
    // `create` left an empty file; one that was there before is untouched and stays.
    if (!before && !isAboutAll(error, signal)) await answered(directory.removeEntry(name)).catch(() => undefined);
    throw error;
  }
}

/** The name a photo's bytes have in the folder. */
export async function photoFileName(bytes: Uint8Array, ending: string): Promise<string> {
  return await sha256Hex(bytes) + (/^[a-z0-9]{1,12}$/u.test(ending) ? `.${ending}` : '');
}

/** Stores a photo unless its whole file is there already, and reads back what was written. */
export async function storePhoto(folder: SafetyCopyFolder, file: string, bytes: Uint8Array, seen: SeenFiles): Promise<void> {
  const photo = { file, bytes: bytes.byteLength };
  if (await checkPhoto(folder, photo, seen) === 'whole') return;
  await writeWhole(folder.photos, file, bytes, folder.signal);
  if (await checkPhoto(folder, photo, seen) !== 'whole') throw new Error('The photo in the folder is not whole.');
}

/** A photo's bytes, or an error when they are not the ones that were stored. Null when the file is gone. */
export async function readStoredPhoto(folder: SafetyCopyFolder, photo: SafetyCopyPhoto): Promise<Uint8Array | null> {
  const file = await fileIn(folder.photos, photo.file, folder.signal);
  if (!file) return null;
  const bytes = new Uint8Array(await answered(file.arrayBuffer(), folder.signal, file.size));
  if (await sha256Hex(bytes) !== photo.file.slice(0, 64)) throw new Error('Its copy in the folder is damaged.');
  return bytes;
}

/** Whether a file of the photo's size is there. Its contents are checked when it is brought back. */
export async function photoIsThere(folder: SafetyCopyFolder, photo: Pick<SafetyCopyPhoto, 'file' | 'bytes'>): Promise<boolean> {
  const file = await fileIn(folder.photos, photo.file, folder.signal).catch((error: unknown) => {
    if (isAboutAll(error, folder.signal)) throw error;
    return null;
  });
  return photo.bytes > 0 && file?.size === photo.bytes;
}

/**
 * Whether the file in the folder holds the photo's bytes. `unread` says nothing about it: a cloud file while offline, or a
 * drive that stumbles, may well be whole a moment later. `gone` can come back too, for the same reasons.
 */
export async function checkPhoto(
  folder: SafetyCopyFolder, photo: Pick<SafetyCopyPhoto, 'file' | 'bytes'>, seen: SeenFiles,
): Promise<'whole' | 'gone' | 'unread'> {
  const { signal } = folder;
  let file: File | null;
  try {
    file = await fileIn(folder.photos, photo.file, signal);
  } catch (error) {
    if (isAboutAll(error, signal)) throw error;
    return 'unread';
  }
  if (!file || file.size !== photo.bytes || file.size === 0) return 'gone';
  if (seen.get(photo.file) === factsOf(file)) return 'whole';
  // One file that is not handed out in time is that file's own trouble; a drive that is away shows at the next request.
  const bytes = await answered(file.arrayBuffer(), signal, file.size).catch(() => null);
  signal?.throwIfAborted();
  if (!bytes) return 'unread';
  if (await sha256Hex(new Uint8Array(bytes)) !== photo.file.slice(0, 64)) return 'gone';
  seen.set(photo.file, factsOf(file));
  return 'whole';
}

/** Whether this very write of a project lies in the folder, with every photo it names. */
export async function copyIsWhole(folder: SafetyCopyFolder, copy: Pick<SafetyCopy, 'writeId' | 'photos'> & { readonly copyId: string }, seen: SeenFiles): Promise<boolean> {
  const name = safetyCopyFileName(copy.copyId);
  const file = await fileIn(folder.projects, name, folder.signal);
  if (!file) return false;
  if (seen.get(name) !== factsOf(file, copy.writeId)) {
    const there = await readSafetyCopy(folder, copy.copyId);
    if (!isWholeCopy(there) || there.writeId !== copy.writeId) return false;
    seen.set(name, factsOf(file, copy.writeId));
  }
  for (const photo of Object.values(copy.photos)) if (await checkPhoto(folder, photo, seen) !== 'whole') return false;
  return true;
}

export async function writeSafetyCopy(folder: SafetyCopyFolder, copy: Omit<SafetyCopy, 'unread'>): Promise<void> {
  const { id, deviceId, cameFrom, writeId, projectId, copiedAt, past, manifest, photos } = copy;
  const body = JSON.stringify({ id, deviceId, cameFrom, writeId, projectId, copiedAt, past, manifest, photos });
  const head = JSON.stringify({ format: FORMAT, version: VERSION, sha256: await sha256Hex(new TextEncoder().encode(body)) });
  await writeWhole(folder.projects, safetyCopyFileName(id), new TextEncoder().encode(`${head}\n${body}`), folder.signal);
}

export function safetyCopyFileName(id: string): string {
  if (!COPY_ID.test(id)) throw new Error('This project has an id that cannot name a file.');
  return `${id}.json`;
}

/** `newer`: written by a later version of the app. `unread`: there, but its contents cannot be had now. */
export type UnreadableSafetyCopy = 'damaged' | 'newer' | 'unread';

export const isWholeCopy = (copy: SafetyCopy | UnreadableSafetyCopy | null): copy is SafetyCopy => copy !== null && typeof copy !== 'string';

/** Null when there is no such copy: an empty file is what a stop before the first whole copy leaves. */
export async function readSafetyCopy(folder: SafetyCopyFolder, id: string): Promise<SafetyCopy | UnreadableSafetyCopy | null> {
  const { signal } = folder;
  let text: string;
  try {
    const file = await fileIn(folder.projects, safetyCopyFileName(id), signal);
    if (!file || file.size === 0) return null;
    text = await answered(file.text(), signal, file.size).catch(() => { throw new Error('This file cannot be read.'); });
    signal?.throwIfAborted();
  } catch (error) {
    if (isAboutAll(error, signal)) throw error;
    return 'unread';
  }
  try {
    const cut = text.indexOf('\n');
    const head: unknown = JSON.parse(text.slice(0, cut));
    const bodyText = text.slice(cut + 1);
    if (!isRecord(head) || head.format !== FORMAT) return 'damaged';
    if (typeof head.version === 'number' && head.version > VERSION) return 'newer';
    if (head.version !== VERSION || head.sha256 !== await sha256Hex(new TextEncoder().encode(bodyText))) return 'damaged';
    const body: unknown = JSON.parse(bodyText);
    if (!isRecord(body) || body.id !== id || typeof body.writeId !== 'string' || typeof body.projectId !== 'string'
      || typeof body.deviceId !== 'string' || typeof body.copiedAt !== 'number' || !isRecord(body.photos)) return 'damaged';
    const photos: Record<string, SafetyCopyPhoto> = {};
    for (const [ref, photo] of Object.entries(body.photos)) {
      if (!isRecord(photo) || typeof photo.file !== 'string' || !PHOTO_FILE.test(photo.file) || typeof photo.bytes !== 'number'
        || typeof photo.key !== 'string' || typeof photo.entry !== 'string') return 'damaged';
      photos[ref] = { file: photo.file, bytes: photo.bytes, key: photo.key, entry: photo.entry,
        ...(Array.isArray(photo.past) ? { past: photo.past.filter(file => typeof file === 'string') } : {}) };
    }
    const from = body.cameFrom;
    const cameFrom = isRecord(from) && typeof from.copyId === 'string' && typeof from.writeId === 'string' ? { copyId: from.copyId, writeId: from.writeId } : undefined;
    return { id, deviceId: body.deviceId, ...(cameFrom ? { cameFrom } : {}), writeId: body.writeId, projectId: body.projectId, copiedAt: body.copiedAt,
      ...(Array.isArray(body.past) ? { past: body.past.filter(hash => typeof hash === 'string') } : {}), photos, ...parseProjectArchiveManifest(body.manifest) };
  } catch {
    return 'damaged';
  }
}

export async function safetyCopyIds(folder: SafetyCopyFolder): Promise<string[]> {
  return [...await fileNamesIn(folder.projects, folder.signal)].filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).filter(id => COPY_ID.test(id));
}

/**
 * Removes earlier states of photos that a newer whole copy has replaced, and answers the ones it had to leave for later.
 * A file that any project's copy still names stays, and nothing goes while one of those copies cannot be read or lies there
 * under another name, as a sync service leaves it (`x 2.json`, `.x.json.icloud`). Copies of deleted projects and of
 * removed photos never come here.
 */
export async function removeReplacedPhotos(folder: SafetyCopyFolder, files: ReadonlySet<string>): Promise<string[]> {
  if (files.size === 0) return [];
  const unused = new Set(files);
  try {
    for (const name of await fileNamesIn(folder.projects, folder.signal)) {
      if (!/\.json/iu.test(name) || name.endsWith('.crswap')) continue;
      const id = name.slice(0, -5);
      if (!name.endsWith('.json') || !COPY_ID.test(id)) return [...files];
      const copy = await readSafetyCopy(folder, id);
      if (!isWholeCopy(copy)) return [...files];
      for (const photo of Object.values(copy.photos)) unused.delete(photo.file);
    }
    for (const file of [...unused]) {
      await answered(folder.photos.removeEntry(file), folder.signal).catch((error: unknown) => { if (!isNotFound(error)) throw error; });
      unused.delete(file);
    }
  } catch { /* The copy itself is whole. What is left over goes after a later one. */ }
  return [...unused];
}
