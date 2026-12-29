// Folder grants: the only folders the desktop shell reads or writes. A grant is a random 32-hex id,
// the folder's realpath and a display name; the renderer only ever sees the id and the name.
//
// Grants live in `<userData>/folder-grants.json`, written atomically (temp file, then rename). A file
// that does not parse, or holds any record of the wrong shape, fails closed: no grants. It is moved
// aside (never deleted) before the next write.
//
// `resolveInside` re-resolves the parent's realpath on every call and refuses anything outside the
// root, a symlink leaf included. Errors carry a contract code only, never a path.

import { randomBytes } from 'node:crypto';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';

import {
  DESKTOP_MAX_GRANTS,
  DESKTOP_MAX_NAME_LENGTH,
  isGrantId,
  isSafeRelativePath,
  type DesktopErrorCode,
  type DesktopFolderGrant,
} from '../../src/lib/platform/host/desktopBridgeContract';

export const GRANTS_FILE_NAME = 'folder-grants.json';
const GRANTS_FILE_VERSION = 1;

/** Thrown for every refusal; the router sends `{ ok: false, code }` and nothing else. */
export class FolderError extends Error {
  readonly desktopCode: DesktopErrorCode;
  constructor(code: DesktopErrorCode) {
    super(code);
    this.desktopCode = code;
  }
}

export interface FolderGrantRecord {
  readonly id: string;
  /** The folder's realpath when granted. Never leaves main. */
  readonly root: string;
  readonly name: string;
}

export interface GrantStoreOptions {
  readonly userDataPath: string;
  readonly homeDir: string;
  /** The engine's own data folder (`~/Library/Application Support/GIMPshop Web`). */
  readonly engineDataPath: string;
}

const HELD_OUT = /hold-?out|held-?out/iu;

/** Roots refused only when they are exactly this folder. */
const EXACT_REFUSED = ['/', '/Users', '/Volumes'];
/** Roots refused when they are this folder or anything inside it. */
const TREE_REFUSED = ['/System', '/Library', '/Applications'];

function isInsideOrEqual(child: string, parent: string): boolean {
  if (child === parent) return true;
  const prefix = parent.endsWith(nodePath.sep) ? parent : parent + nodePath.sep;
  return child.startsWith(prefix);
}

async function realOrSelf(path: string): Promise<string> {
  try {
    return await nodeFs.realpath(path);
  } catch {
    return nodePath.resolve(path);
  }
}

/**
 * Why a realpath may not be granted, or null. Refused: `/`, the home folder itself, `/Users`,
 * `/Volumes` itself, anything in `/System`, `/Library` or `/Applications`, the app's `userData` and the
 * engine's data folder (the folder itself, anything inside, or any folder that contains them), and
 * any path naming holdout or heldout.
 */
export async function refusedRoot(realRoot: string, options: GrantStoreOptions): Promise<'denied' | null> {
  if (!nodePath.isAbsolute(realRoot)) return 'denied';
  if (HELD_OUT.test(realRoot)) return 'denied';
  const exact = new Set<string>();
  for (const path of [...EXACT_REFUSED, options.homeDir]) {
    exact.add(nodePath.resolve(path));
    exact.add(await realOrSelf(path));
  }
  if (exact.has(realRoot)) return 'denied';
  for (const path of TREE_REFUSED) {
    if (isInsideOrEqual(realRoot, path) || isInsideOrEqual(realRoot, await realOrSelf(path))) return 'denied';
  }
  for (const path of [options.userDataPath, options.engineDataPath]) {
    for (const form of new Set([nodePath.resolve(path), await realOrSelf(path)])) {
      if (isInsideOrEqual(realRoot, form) || isInsideOrEqual(form, realRoot)) return 'denied';
    }
  }
  return null;
}

/** A display name for a folder: its base name, without NUL, slashes or backslashes, at most 255. */
export function displayName(realRoot: string): string {
  const base = nodePath.basename(realRoot).replace(/[\u0000/\\]/gu, '_').slice(0, DESKTOP_MAX_NAME_LENGTH);
  return base.length > 0 ? base : 'Folder';
}

function isRecordShape(value: unknown): value is FolderGrantRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  return keys.length === 3
    && isGrantId(record.id)
    && typeof record.root === 'string' && nodePath.isAbsolute(record.root) && !record.root.includes('\0')
    && typeof record.name === 'string' && record.name.length >= 1 && record.name.length <= DESKTOP_MAX_NAME_LENGTH
    && !/[\u0000/\\]/u.test(record.name);
}

/** Parses the grant file's text; anything off-shape is null (fail closed). */
export function parseGrantsFile(text: string): FolderGrantRecord[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const file = parsed as Record<string, unknown>;
  if (file.version !== GRANTS_FILE_VERSION || !Array.isArray(file.grants)) return null;
  if (file.grants.length > DESKTOP_MAX_GRANTS) return null;
  if (!file.grants.every(isRecordShape)) return null;
  const grants = (file.grants as FolderGrantRecord[]).map(grant => ({ id: grant.id, root: grant.root, name: grant.name }));
  if (new Set(grants.map(grant => grant.id)).size !== grants.length) return null;
  return grants;
}

/** Writes `text` to `file` atomically: an exclusive temp file beside it, fsync, then rename. */
export async function writeFileAtomic(file: string, text: string): Promise<void> {
  const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  const handle = await nodeFs.open(temp, 'wx', 0o600);
  try {
    await handle.writeFile(text, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await nodeFs.rename(temp, file);
  } catch (error) {
    await nodeFs.unlink(temp).catch(() => undefined);
    throw error;
  }
}

export interface GrantStore {
  list(): Promise<readonly DesktopFolderGrant[]>;
  /** True when the stored grants file was damaged and failed closed, until a valid save moves it aside. */
  damaged?(): Promise<boolean>;
  /** The stored record, or `not-found`. */
  get(id: string): Promise<FolderGrantRecord>;
  /** Grants `path` (resolved to its realpath); the same folder twice returns the same grant. */
  add(path: string): Promise<DesktopFolderGrant>;
  /** Drops the grant only; never touches the folder. `not-found` when unknown. */
  remove(id: string): Promise<void>;
}

export function createGrantStore(options: GrantStoreOptions): GrantStore {
  const file = nodePath.join(options.userDataPath, GRANTS_FILE_NAME);
  let cache = null as FolderGrantRecord[] | null;
  let corrupt = false;
  // Serialises read-modify-write so two picks never lose one grant.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  };

  const load = async (): Promise<FolderGrantRecord[]> => {
    if (cache !== null) return cache;
    let text: string;
    try {
      text = await nodeFs.readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        cache = [];
        return cache;
      }
      throw new FolderError('failed');
    }
    const parsed = parseGrantsFile(text);
    corrupt = parsed === null;
    cache = parsed ?? [];
    return cache;
  };

  const save = async (grants: FolderGrantRecord[]): Promise<void> => {
    if (corrupt) {
      // Fail closed kept the person's grants out; keep the bytes too, beside the new file.
      await nodeFs.rename(file, `${file}.corrupt-${Date.now()}`).catch(() => undefined);
      corrupt = false;
    }
    await writeFileAtomic(file, `${JSON.stringify({ version: GRANTS_FILE_VERSION, grants }, null, 2)}\n`);
    cache = grants;
  };

  return {
    list: () => serial(async () => (await load()).map(grant => ({ id: grant.id, name: grant.name }))),
    damaged: () => serial(async () => { await load(); return corrupt; }),
    get: id => serial(async () => {
      const grant = isGrantId(id) ? (await load()).find(entry => entry.id === id) : undefined;
      if (grant === undefined) throw new FolderError('not-found');
      return grant;
    }),
    add: path => serial(async () => {
      let real: string;
      try {
        real = await nodeFs.realpath(path);
        if (!(await nodeFs.stat(real)).isDirectory()) throw new FolderError('bad-request');
      } catch (error) {
        if (error instanceof FolderError) throw error;
        throw new FolderError('not-found');
      }
      if ((await refusedRoot(real, options)) !== null) throw new FolderError('denied');
      const grants = await load();
      const existing = grants.find(grant => grant.root === real);
      if (existing !== undefined) return { id: existing.id, name: existing.name };
      if (grants.length >= DESKTOP_MAX_GRANTS) throw new FolderError('too-large');
      const grant: FolderGrantRecord = { id: randomBytes(16).toString('hex'), root: real, name: displayName(real) };
      await save([...grants, grant]);
      return { id: grant.id, name: grant.name };
    }),
    remove: id => serial(async () => {
      const grants = await load();
      if (!grants.some(grant => grant.id === id)) throw new FolderError('not-found');
      await save(grants.filter(grant => grant.id !== id));
    }),
  };
}

// --- Containment -----------------------------------------------------------------------------

/**
 * The grant's root as it is now. A folder that was moved, deleted or replaced (its realpath no
 * longer equals the stored root, or it is not a folder) is `not-found`; it is never re-created.
 */
export async function liveRoot(grant: FolderGrantRecord): Promise<string> {
  try {
    const real = await nodeFs.realpath(grant.root);
    if (real !== grant.root) throw new FolderError('not-found');
    if (!(await nodeFs.stat(real)).isDirectory()) throw new FolderError('not-found');
    return real;
  } catch {
    throw new FolderError('not-found');
  }
}

export interface ResolvedPath {
  /** The absolute target: the parent's realpath plus the leaf name. Never leaves main. */
  readonly absolute: string;
  /** The parent's realpath, to compare again after an open. */
  readonly parentReal: string;
  readonly root: string;
  /** False when the leaf does not exist (only with `allowMissing`). */
  readonly exists: boolean;
}

/**
 * Resolves `relative` inside the grant. Refuses (`bad-request`) a path the contract would refuse:
 * `..`, absolute, too long, control characters. Refuses (`denied`) a parent whose realpath leaves the
 * root and a leaf that is a symlink; refuses (`bad-request`) a leaf that is neither a file nor a folder
 * (FIFO, socket, device). A missing leaf is `not-found` unless `allowMissing`.
 */
export async function resolveInside(
  grant: FolderGrantRecord,
  relative: string,
  options: { readonly allowMissing?: boolean } = {},
): Promise<ResolvedPath> {
  if (!isSafeRelativePath(relative)) throw new FolderError('bad-request');
  const root = await liveRoot(grant);
  const joined = nodePath.join(root, ...relative.split('/'));
  if (!isInsideOrEqual(joined, root) || joined === root) throw new FolderError('bad-request');
  let parentReal: string;
  try {
    parentReal = await nodeFs.realpath(nodePath.dirname(joined));
  } catch {
    throw new FolderError('not-found');
  }
  if (!isInsideOrEqual(parentReal, root)) throw new FolderError('denied');
  const absolute = nodePath.join(parentReal, nodePath.basename(joined));
  let exists = true;
  try {
    const stat = await nodeFs.lstat(absolute);
    if (stat.isSymbolicLink()) throw new FolderError('denied');
    // A FIFO, socket or device is never a photo: opening a FIFO blocks a threadpool thread forever.
    if (!stat.isFile() && !stat.isDirectory()) throw new FolderError('bad-request');
  } catch (error) {
    if (error instanceof FolderError) throw error;
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new FolderError('failed');
    if (options.allowMissing !== true) throw new FolderError('not-found');
    exists = false;
  }
  return { absolute, parentReal, root, exists };
}

/** After an open: the parent still resolves to the same folder, inside the root. */
export async function parentUnchanged(resolved: ResolvedPath): Promise<boolean> {
  try {
    const now = await nodeFs.realpath(nodePath.dirname(resolved.absolute));
    return now === resolved.parentReal && isInsideOrEqual(now, resolved.root);
  } catch {
    return false;
  }
}
