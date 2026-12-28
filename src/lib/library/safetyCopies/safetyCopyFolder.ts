/**
 * The folder that holds safety copies of projects, on the person's own disk:
 *
 *   Project Copies/Projects/<copy id>.json   one project: its archive manifest, and which file holds each photo
 *   Project Copies/Photos/<sha256>.<ending>  one photo; the same photo in two projects is one file
 *
 * `createWritable` writes into a file beside the old one and swaps it in on `close`, so a stop in the middle leaves the
 * old copy as it was. A project's file is written last and names only photos that are already whole.
 */
import { isRecord } from '@/lib/guards';
import { parseProjectArchiveManifest, type ProjectArchiveManifest } from '@/lib/project/projectArchive';
import type { ProjectArchiveUnread } from '@/lib/project/projectArchiveDetails';

export const SAFETY_COPIES_FOLDER = 'Project Copies';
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

export interface SafetyCopy {
  readonly id: string;
  /** New with every write, so a device sees when another one wrote last. */
  readonly writeId: string;
  readonly projectId: string;
  readonly copiedAt: number;
  readonly manifest: ProjectArchiveManifest;
  readonly unread: ProjectArchiveUnread;
  /** By the photo's id in the manifest. */
  readonly photos: Readonly<Record<string, SafetyCopyPhoto>>;
}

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

const subfolder = (parent: FileSystemDirectoryHandle, name: string, create = false): Promise<FileSystemDirectoryHandle> =>
  parent.getDirectoryHandle(name, { create });

async function existingFolder(parent: FileSystemDirectoryHandle): Promise<SafetyCopyFolder | null> {
  try {
    return { projects: await subfolder(parent, PROJECTS), photos: await subfolder(parent, PHOTOS) };
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** The copies in a folder the person picked: the folder that holds `Project Copies`, or `Project Copies` itself. */
export async function findSafetyCopyFolder(picked: FileSystemDirectoryHandle): Promise<SafetyCopyFolder | null> {
  const itself = await existingFolder(picked);
  if (itself) return itself;
  try {
    return await existingFolder(await subfolder(picked, SAFETY_COPIES_FOLDER));
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

export async function openSafetyCopyFolder(picked: FileSystemDirectoryHandle, readMe: string): Promise<SafetyCopyFolder> {
  const found = await findSafetyCopyFolder(picked);
  if (found) return found;
  const root = await subfolder(picked, SAFETY_COPIES_FOLDER, true);
  await writeWhole(root, 'Read Me.txt', new TextEncoder().encode(readMe));
  return {
    projects: await subfolder(root, PROJECTS, true),
    photos: await subfolder(root, PHOTOS, true),
  };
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

/** Stores a photo unless the same bytes are there already. Answers its file name. */
export async function storePhoto(folder: SafetyCopyFolder, bytes: Uint8Array, ending: string): Promise<string> {
  const name = await sha256Hex(bytes) + (/^[a-z0-9]{1,12}$/u.test(ending) ? `.${ending}` : '');
  if ((await fileIn(folder.photos, name))?.size !== bytes.byteLength) await writeWhole(folder.photos, name, bytes);
  return name;
}

/** A photo's bytes, or an error when they are not the ones that were stored. Null when the file is gone. */
export async function readStoredPhoto(folder: SafetyCopyFolder, photo: SafetyCopyPhoto): Promise<Uint8Array | null> {
  const file = await fileIn(folder.photos, photo.file);
  if (!file) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (await sha256Hex(bytes) !== photo.file.slice(0, 64)) throw new Error('Its copy in the folder is damaged.');
  return bytes;
}

export async function photoIsWhole(folder: SafetyCopyFolder, photo: SafetyCopyPhoto): Promise<boolean> {
  return (await fileIn(folder.photos, photo.file))?.size === photo.bytes;
}

export async function writeSafetyCopy(folder: SafetyCopyFolder, copy: Omit<SafetyCopy, 'unread'>): Promise<void> {
  const { id, writeId, projectId, copiedAt, manifest, photos } = copy;
  const body = JSON.stringify({ id, writeId, projectId, copiedAt, manifest, photos });
  const head = JSON.stringify({ format: FORMAT, version: VERSION, sha256: await sha256Hex(new TextEncoder().encode(body)) });
  await writeWhole(folder.projects, safetyCopyFileName(id), new TextEncoder().encode(`${head}\n${body}`));
}

export function safetyCopyFileName(id: string): string {
  if (!COPY_ID.test(id)) throw new Error('This project has an id that cannot name a file.');
  return `${id}.json`;
}

/** `newer`: written by a later version of the app. */
export type UnreadableSafetyCopy = 'damaged' | 'newer';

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
      || typeof body.copiedAt !== 'number' || !isRecord(body.photos)) return 'damaged';
    const photos: Record<string, SafetyCopyPhoto> = {};
    for (const [ref, photo] of Object.entries(body.photos)) {
      if (!isRecord(photo) || typeof photo.file !== 'string' || !PHOTO_FILE.test(photo.file) || typeof photo.bytes !== 'number'
        || typeof photo.key !== 'string' || typeof photo.entry !== 'string') return 'damaged';
      photos[ref] = { file: photo.file, bytes: photo.bytes, key: photo.key, entry: photo.entry };
    }
    return { id, writeId: body.writeId, projectId: body.projectId, copiedAt: body.copiedAt, photos, ...parseProjectArchiveManifest(body.manifest) };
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
    if (copy === null || typeof copy === 'string') return;
    for (const photo of Object.values(copy.photos)) unused.delete(photo.file);
  }
  for (const file of unused) await folder.photos.removeEntry(file).catch(() => undefined);
}
