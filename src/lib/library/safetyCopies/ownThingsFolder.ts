/**
 * `Own Things` in the safety copies folder: one file for each computer, and beside it the logos and unsaved photos it
 * names. A computer writes only files that begin with its own id. The file that names the others is written last.
 */
import { isRecord } from '@/lib/guards';
import { createId } from '@/model/Layer';
import { fileIn, fileNamesIn, isNotFound, answered, sha256Hex, subfolder, writeWhole, type SafetyCopyFolder } from './safetyCopyFolder';

const FOLDER = 'Own Things';
const FORMAT = 'gates-own-things';
const VERSION = 1;
const DEVICE = /^[A-Za-z0-9-]{1,64}$/u;
const PART = /^[A-Za-z0-9-]{1,64}_[0-9a-f]{64}\.(?:png|gates)$/u;

export interface OwnPart { readonly file: string; readonly bytes: number }
export interface OwnLogo extends OwnPart { readonly id: string; readonly width: number; readonly height: number }
/** A photo with edits that were never saved, as a project file. */
export interface UnsavedPhoto extends OwnPart {
  /** The computer it was edited on, a dot, and its tab there. */
  readonly id: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly layerCount: number;
  readonly savedAt: number;
  /** The project photo it was opened from, as the computer that copied it names it. */
  readonly photo?: PhotoOfProject;
}
export interface PhotoOfProject {
  readonly projectId: string;
  readonly project: string;
  readonly refId: string;
  /** The photo's file in the folder that the edits began from; absent when the photo has changed since. */
  readonly file?: string;
}
/** What lies beside a project and not in it. Every field may be missing. */
export interface BesideProject { readonly name: string; readonly isPinned?: boolean; /** By the start of the storage key, exactly as stored. */ readonly settings?: Readonly<Record<string, string>> }
export interface OwnThings {
  readonly deviceId: string;
  readonly writeId: string;
  readonly copiedAt: number;
  /** By storage key, exactly as stored. */
  readonly lists: Readonly<Record<string, string>>;
  readonly logos: readonly OwnLogo[];
  readonly unsaved: readonly UnsavedPhoto[];
  /** By row, the fingerprints of its earlier states, oldest first: they tell a computer which of two states is the later one. */
  readonly past?: Readonly<Record<string, readonly string[]>>;
  /** By the id that projects have on that computer. */
  readonly projects?: Readonly<Record<string, BesideProject>>;
  /** What could not be put in, by name. */
  readonly leftOut: readonly string[];
}

const directory = (folder: SafetyCopyFolder, create: boolean): Promise<FileSystemDirectoryHandle | null> =>
  subfolder(folder.root, FOLDER, folder.signal, create).catch((error: unknown) => { if (!create && isNotFound(error)) return null; throw error; });

const isPart = (value: unknown): value is Record<string, unknown> => isRecord(value) && typeof value.id === 'string'
  && typeof value.file === 'string' && PART.test(value.file) && [value.bytes, value.width, value.height].every(size => typeof size === 'number' && size > 0);

function parse(body: unknown, deviceId: string): OwnThings | null {
  if (!isRecord(body) || body.deviceId !== deviceId || typeof body.writeId !== 'string' || typeof body.copiedAt !== 'number' || !isRecord(body.lists)
    || !Array.isArray(body.logos) || !Array.isArray(body.unsaved) || !Array.isArray(body.leftOut)) return null;
  if (!Object.values(body.lists).every(value => typeof value === 'string') || !body.logos.every(isPart)
    || !body.unsaved.every(row => isPart(row) && typeof row.name === 'string' && typeof row.layerCount === 'number' && typeof row.savedAt === 'number')) return null;
  // Both came later than the format, and are left out rather than trusted when they are not what they should be.
  const { past, projects, ...rest } = body;
  const isPast = isRecord(past) && Object.values(past).every(states => Array.isArray(states) && states.every(state => typeof state === 'string'));
  const isBeside = isRecord(projects) && Object.values(projects).every(row => isRecord(row) && typeof row.name === 'string'
    && (row.settings === undefined || (isRecord(row.settings) && Object.values(row.settings).every(value => typeof value === 'string'))));
  return { ...rest, ...(isPast ? { past } : {}), ...(isBeside ? { projects } : {}) } as unknown as OwnThings;
}

/** `newer`: a later version of the app wrote it. `damaged`: its checksum does not fit. Null when there is none. */
export async function readOwnThings(folder: SafetyCopyFolder, deviceId: string): Promise<OwnThings | 'newer' | 'damaged' | null> {
  const own = await directory(folder, false);
  const file = own && await fileIn(own, `${deviceId}.json`, folder.signal);
  if (!file || file.size === 0) return null;
  const text = await answered(file.text(), folder.signal, file.size);
  const cut = text.indexOf('\n');
  try {
    const head: unknown = JSON.parse(text.slice(0, cut));
    if (!isRecord(head) || head.format !== FORMAT) return 'damaged';
    if (typeof head.version === 'number' && head.version > VERSION) return 'newer';
    const body = text.slice(cut + 1);
    return head.sha256 === await sha256Hex(new TextEncoder().encode(body)) ? parse(JSON.parse(body), deviceId) ?? 'damaged' : 'damaged';
  } catch { return 'damaged'; }
}

export async function ownThingsDevices(folder: SafetyCopyFolder): Promise<string[]> {
  const own = await directory(folder, false);
  return own ? [...await fileNamesIn(own, folder.signal)].filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).filter(id => DEVICE.test(id)) : [];
}

/** The part's bytes, or null when they are missing or not the ones that were stored. */
export async function readOwnPart(folder: SafetyCopyFolder, part: OwnPart): Promise<Uint8Array | null> {
  const own = await directory(folder, false);
  const file = own && await fileIn(own, part.file, folder.signal);
  if (!file || file.size !== part.bytes) return null;
  const bytes = new Uint8Array(await answered(file.arrayBuffer(), folder.signal, file.size));
  return part.file.includes(`_${await sha256Hex(bytes)}.`) ? bytes : null;
}

export async function ownPartIsThere(folder: SafetyCopyFolder, part: OwnPart): Promise<boolean> {
  const own = await directory(folder, false);
  return (own && await fileIn(own, part.file, folder.signal))?.size === part.bytes;
}

export async function storeOwnPart(folder: SafetyCopyFolder, deviceId: string, bytes: Uint8Array, ending: 'png' | 'gates'): Promise<OwnPart> {
  const part = { file: `${deviceId}_${await sha256Hex(bytes)}.${ending}`, bytes: bytes.byteLength };
  if (!await ownPartIsThere(folder, part)) await writeWhole((await directory(folder, true))!, part.file, bytes, folder.signal);
  return part;
}

/** Writes this computer's file unless it says the same already, then removes the parts of its own that nothing names any more. */
export async function writeOwnThings(folder: SafetyCopyFolder, things: Omit<OwnThings, 'writeId' | 'copiedAt'>, now = Date.now()): Promise<OwnThings> {
  const { deviceId, logos, unsaved } = things;
  const before = await readOwnThings(folder, deviceId);
  if (before === 'newer') throw new Error('A newer version of the app wrote this file.');
  const facts = (value: Omit<OwnThings, 'writeId' | 'copiedAt'>) => JSON.stringify([value.lists, value.logos, value.unsaved, value.past, value.projects, value.leftOut]);
  if (before && before !== 'damaged' && facts(before) === facts(things)) return before;
  const next: OwnThings = { ...things, writeId: createId('write'), copiedAt: now };
  const body = JSON.stringify(next);
  const head = JSON.stringify({ format: FORMAT, version: VERSION, sha256: await sha256Hex(new TextEncoder().encode(body)) });
  const own = (await directory(folder, true))!;
  await writeWhole(own, `${deviceId}.json`, new TextEncoder().encode(`${head}\n${body}`), folder.signal);
  const back = await readOwnThings(folder, deviceId);
  if (!back || typeof back === 'string' || back.writeId !== next.writeId) throw new Error('The file in the folder is not whole.');
  const named = new Set([...logos, ...unsaved].map(part => part.file));
  for (const name of await fileNamesIn(own, folder.signal)) {
    if (PART.test(name) && name.startsWith(`${deviceId}_`) && !named.has(name)) await answered(own.removeEntry(name), folder.signal).catch(() => undefined);
  }
  return next;
}
