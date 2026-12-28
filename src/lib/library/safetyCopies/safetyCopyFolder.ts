/**
 * The folder that holds safety copies of projects, on the person's own disk:
 *
 *   Project Copies/safety-copies.json        our mark: only a folder that holds it is written into
 *   Project Copies/Projects/<copy id>.json   one project: its archive manifest, and which file holds each photo
 *   Project Copies/Photos/<sha256>.<ending>  one photo; the same photo in two projects is one file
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
const COPY_ID = /^[A-Za-z0-9_-]{1,128}$/u;
const PHOTO_FILE = /^[0-9a-f]{64}(?:\.[a-z0-9]{1,12})?$/u;

/** One photo's file in the folder. `key` says which state of the photo it is, so an unchanged photo is not read again. */
export interface SafetyCopyPhoto {
  readonly file: string;
  readonly bytes: number;
  readonly key: string;
  readonly entry: string;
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
  readonly projects: FileSystemDirectoryHandle;
  readonly photos: FileSystemDirectoryHandle;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function isNotFound(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === 'NotFoundError';
}

const isOtherKind = (error: unknown): boolean => (error as { name?: unknown } | null)?.name === 'TypeMismatchError';

const subfolder = (parent: FileSystemDirectoryHandle, name: string, create = false): Promise<FileSystemDirectoryHandle> =>
  parent.getDirectoryHandle(name, { create });

async function existingFolder(parent: FileSystemDirectoryHandle): Promise<SafetyCopyFolder | null> {
  try {
    return { projects: await subfolder(parent, PROJECTS), photos: await subfolder(parent, PHOTOS) };
  } catch (error) {
    if (isNotFound(error) || isOtherKind(error)) return null;
    throw error;
  }
}

async function hasOurMark(directory: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    const file = await fileIn(directory, MARK_FILE);
    const mark: unknown = file && file.size < 4096 ? JSON.parse(await file.text()) : null;
    return isRecord(mark) && mark.format === MARK_FORMAT;
  } catch (error) {
    if (error instanceof SyntaxError || isOtherKind(error)) return false;
    throw error;
  }
}

/** The picked folder itself, or the first `Project Copies` in it, that `isOurs` accepts. */
async function ourFolderIn(
  picked: FileSystemDirectoryHandle, isOurs: (directory: FileSystemDirectoryHandle) => Promise<boolean>,
): Promise<FileSystemDirectoryHandle | null> {
  if (await isOurs(picked)) return picked;
  const names = [...await fileNamesIn(picked)].filter(name => OUR_FOLDER_NAME.test(name));
  for (const name of names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    try {
      const directory = await subfolder(picked, name);
      if (await isOurs(directory)) return directory;
    } catch (error) {
      if (!isOtherKind(error) && !isNotFound(error)) throw error;
    }
  }
  return null;
}

/**
 * The copies in a folder the person picked, only to read them. A folder that lost its mark still counts when a whole copy
 * lies in it; copying never goes on in such a folder.
 */
export async function findSafetyCopyFolder(picked: FileSystemDirectoryHandle): Promise<SafetyCopyFolder | null> {
  const marked = await ourFolderIn(picked, hasOurMark);
  if (marked) return existingFolder(marked);
  const unmarked = await ourFolderIn(picked, async directory => {
    const folder = await existingFolder(directory);
    if (folder) for (const id of await safetyCopyIds(folder)) if (isWholeCopy(await readSafetyCopy(folder, id))) return true;
    return false;
  });
  return unmarked && existingFolder(unmarked);
}

/** The folder to copy into. Without one that holds our mark, a new one is made under a name that is free. */
export async function openSafetyCopyFolder(picked: FileSystemDirectoryHandle, readMe: string): Promise<SafetyCopyFolder> {
  const root = await ourFolderIn(picked, hasOurMark) ?? await makeOurFolder(picked, readMe);
  return { projects: await subfolder(root, PROJECTS, true), photos: await subfolder(root, PHOTOS, true) };
}

async function makeOurFolder(picked: FileSystemDirectoryHandle, readMe: string): Promise<FileSystemDirectoryHandle> {
  for (let count = 1; ; count += 1) {
    const name = count === 1 ? SAFETY_COPIES_FOLDER : `${SAFETY_COPIES_FOLDER} ${count.toString()}`;
    // Asked by name, not looked up in a list: on most disks `project copies` is the same folder.
    const free = await subfolder(picked, name).then(() => false, (error: unknown) => {
      if (isNotFound(error)) return true;
      if (isOtherKind(error)) return false;
      throw error;
    });
    if (!free) continue;
    const root = await subfolder(picked, name, true);
    if ((await fileNamesIn(root)).size > 0) continue;
    await writeWhole(root, MARK_FILE, new TextEncoder().encode(JSON.stringify({ format: MARK_FORMAT, version: VERSION })));
    await writeWhole(root, 'Read Me.txt', new TextEncoder().encode(readMe));
    return root;
  }
}

export async function fileNamesIn(directory: FileSystemDirectoryHandle): Promise<Set<string>> {
  const names = new Set<string>();
  for await (const name of directory.keys()) names.add(name);
  return names;
}

async function fileIn(directory: FileSystemDirectoryHandle, name: string): Promise<File | null> {
  try {
    return await (await directory.getFileHandle(name)).getFile();
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

export async function writeWhole(directory: FileSystemDirectoryHandle, name: string, bytes: Uint8Array): Promise<void> {
  const before = await fileIn(directory, name);
  const handle = await directory.getFileHandle(name, { create: true });
  try {
    if (!handle.createWritable) throw new Error('This browser cannot write into the folder.');
    const writer = await handle.createWritable();
    try {
      await writer.write(bytes as Uint8Array<ArrayBuffer>);
      await writer.close();
    } catch (error) {
      await writer.abort?.().catch(() => undefined);
      throw error;
    }
    if ((await handle.getFile()).size !== bytes.byteLength) throw new Error('The file in the folder is not whole.');
  } catch (error) {
    // `create` left an empty file; one that was there before is untouched and stays.
    if (!before) await directory.removeEntry(name).catch(() => undefined);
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
  if (await photoIsWhole(folder, photo, seen)) return;
  await writeWhole(folder.photos, file, bytes);
  if (!await photoIsWhole(folder, photo, seen)) throw new Error('The photo in the folder is not whole.');
}

/** A photo's bytes, or an error when they are not the ones that were stored. Null when the file is gone. */
export async function readStoredPhoto(folder: SafetyCopyFolder, photo: SafetyCopyPhoto): Promise<Uint8Array | null> {
  const file = await fileIn(folder.photos, photo.file);
  if (!file) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (await sha256Hex(bytes) !== photo.file.slice(0, 64)) throw new Error('Its copy in the folder is damaged.');
  return bytes;
}

/** Whether a file of the photo's size is there. Its contents are checked when it is brought back. */
export async function photoIsThere(folder: SafetyCopyFolder, photo: Pick<SafetyCopyPhoto, 'file' | 'bytes'>): Promise<boolean> {
  return photo.bytes > 0 && (await fileIn(folder.photos, photo.file))?.size === photo.bytes;
}

/** Whether the file in the folder holds the photo's bytes. */
export async function photoIsWhole(folder: SafetyCopyFolder, photo: Pick<SafetyCopyPhoto, 'file' | 'bytes'>, seen: SeenFiles): Promise<boolean> {
  const file = await fileIn(folder.photos, photo.file);
  if (!file || file.size !== photo.bytes || file.size === 0) return false;
  if (seen.get(photo.file) === factsOf(file)) return true;
  const bytes = await file.arrayBuffer().catch(() => null);
  if (!bytes || await sha256Hex(new Uint8Array(bytes)) !== photo.file.slice(0, 64)) return false;
  seen.set(photo.file, factsOf(file));
  return true;
}

/** Whether this very write of a project lies in the folder, with every photo it names. */
export async function copyIsWhole(folder: SafetyCopyFolder, copy: Pick<SafetyCopy, 'writeId' | 'photos'> & { readonly copyId: string }, seen: SeenFiles): Promise<boolean> {
  const name = safetyCopyFileName(copy.copyId);
  const file = await fileIn(folder.projects, name);
  if (!file) return false;
  if (seen.get(name) !== factsOf(file, copy.writeId)) {
    const there = await readSafetyCopy(folder, copy.copyId);
    if (!isWholeCopy(there) || there.writeId !== copy.writeId) return false;
    seen.set(name, factsOf(file, copy.writeId));
  }
  for (const photo of Object.values(copy.photos)) if (!await photoIsWhole(folder, photo, seen)) return false;
  return true;
}

export async function writeSafetyCopy(folder: SafetyCopyFolder, copy: Omit<SafetyCopy, 'unread'>): Promise<void> {
  const { id, deviceId, cameFrom, writeId, projectId, copiedAt, manifest, photos } = copy;
  const body = JSON.stringify({ id, deviceId, cameFrom, writeId, projectId, copiedAt, manifest, photos });
  const head = JSON.stringify({ format: FORMAT, version: VERSION, sha256: await sha256Hex(new TextEncoder().encode(body)) });
  await writeWhole(folder.projects, safetyCopyFileName(id), new TextEncoder().encode(`${head}\n${body}`));
}

export function safetyCopyFileName(id: string): string {
  if (!COPY_ID.test(id)) throw new Error('This project has an id that cannot name a file.');
  return `${id}.json`;
}

/** `newer`: written by a later version of the app. */
export type UnreadableSafetyCopy = 'damaged' | 'newer';

export const isWholeCopy = (copy: SafetyCopy | UnreadableSafetyCopy | null): copy is SafetyCopy => copy !== null && typeof copy !== 'string';

/** Null when there is no such copy: an empty file is what a stop before the first whole copy leaves. */
export async function readSafetyCopy(folder: SafetyCopyFolder, id: string): Promise<SafetyCopy | UnreadableSafetyCopy | null> {
  const file = await fileIn(folder.projects, safetyCopyFileName(id));
  if (!file || file.size === 0) return null;
  const text = await file.text();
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
      photos[ref] = { file: photo.file, bytes: photo.bytes, key: photo.key, entry: photo.entry };
    }
    const from = body.cameFrom;
    const cameFrom = isRecord(from) && typeof from.copyId === 'string' && typeof from.writeId === 'string' ? { copyId: from.copyId, writeId: from.writeId } : undefined;
    return { id, deviceId: body.deviceId, ...(cameFrom ? { cameFrom } : {}), writeId: body.writeId, projectId: body.projectId, copiedAt: body.copiedAt, photos, ...parseProjectArchiveManifest(body.manifest) };
  } catch {
    return 'damaged';
  }
}

export async function safetyCopyIds(folder: SafetyCopyFolder): Promise<string[]> {
  return [...await fileNamesIn(folder.projects)].filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).filter(id => COPY_ID.test(id));
}

/**
 * Removes earlier states of photos that a newer whole copy has replaced. A file any project's copy still names stays,
 * and nothing goes while one of those copies cannot be read. Copies of deleted projects and of removed photos never come here.
 */
export async function removeReplacedPhotos(folder: SafetyCopyFolder, files: ReadonlySet<string>): Promise<void> {
  if (files.size === 0) return;
  const unused = new Set(files);
  for (const id of await safetyCopyIds(folder)) {
    const copy = await readSafetyCopy(folder, id);
    if (!isWholeCopy(copy)) return;
    for (const photo of Object.values(copy.photos)) unused.delete(photo.file);
  }
  for (const file of unused) await folder.photos.removeEntry(file).catch(() => undefined);
}
