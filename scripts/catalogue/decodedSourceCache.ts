// A Method run decodes each photo up to three times (set scan, caption scan, the photo's own prepare). This cache
// keeps the first `decodeSourceSrgb` result on local disk for the rest of the run, shared by the parent and its
// forked workers, so the later passes read pixels back instead of decoding the JPEG again.
//
// Stored data: decoded photo pixels. They live only in one private directory per parent process under the OS temp
// directory (mode 0700, never under the repo), are never logged, and are removed when the parent exits. A directory
// left by a parent that died is removed at the next start, once its pid is no longer alive.
//
// Every failure is a miss: a missing, torn or corrupted entry, a full cap or any I/O error decodes exactly as before.
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statfsSync, statSync,
  unlinkSync, utimesSync, writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeSourceSrgb, type BrowserColorDecoder, type DecodedSource, type DecodeResult } from '../marketplaceBatch/decode';

/** Fork environment variable that hands the parent's cache directory to its workers. */
export const DECODED_SOURCE_CACHE_ENV = 'GIMPSHOP_DECODED_SOURCE_CACHE_DIR';
/** Set to `off` to disable the cache for a process tree. */
export const DECODED_SOURCE_CACHE_SWITCH_ENV = 'GIMPSHOP_DECODED_SOURCE_CACHE';
const DIRECTORY_PREFIX = 'gimpshop-decoded-';
const DEFAULT_CAP_BYTES = 4 * 1024 ** 3;
const FREE_DISK_SHARE = 0.1;
const MAGIC = Buffer.from('GSDSC1\n', 'latin1');
const ENTRY_SUFFIX = '.bin';
/** An entry's mtime set to this marks it as read at least once; its atime then holds the read time. */
const READ_MARK_MTIME = 1;

/** How a call site uses the cache. `consume` is the last decode of a photo in a run: read and remove, never write. */
export type DecodedSourceCacheUse = 'share' | 'consume';

export interface DecodedSourceCache {
  readonly directory: string;
  readonly capBytes: number;
  /** True when this process created the directory and removes it on close. */
  readonly owner: boolean;
  read(key: string, use: DecodedSourceCacheUse): DecodeResult | null;
  write(key: string, source: DecodedSource): boolean;
  close(): void;
}

let decoderIdentity = null as string | null;
/**
 * The colour decoder's identity: the decode and ICC conversion sources plus the runtime. Pixels cached by one build
 * of the decoder are never served to another, even though a cache directory never outlives its process tree.
 */
function colourDecoderIdentity(): string {
  if (decoderIdentity !== null) return decoderIdentity;
  const hash = createHash('sha256').update('decodeSourceSrgb-v1\0').update(process.version);
  for (const name of ['../marketplaceBatch/decode.ts', '../marketplaceBatch/iccConvert.ts']) {
    hash.update('\0').update(readFileSync(fileURLToPath(new URL(name, import.meta.url))));
  }
  return decoderIdentity = hash.digest('hex');
}

export function decodedSourceKey(bytes: Uint8Array): string {
  return createHash('sha256').update(colourDecoderIdentity()).update('\0').update(bytes).digest('hex');
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Removes cache directories whose parent process is gone. Only this user's directories, only our prefix. */
export function sweepDeadDecodedSourceCaches(root = tmpdir()): number {
  let removed = 0;
  let names: string[];
  try { names = readdirSync(root); } catch { return 0; }
  const uid = process.getuid?.();
  for (const name of names) {
    const match = /^gimpshop-decoded-(\d+)-[0-9a-f]+$/u.exec(name);
    if (!match) continue;
    const pid = Number(match[1]);
    if (pid === process.pid || pidAlive(pid)) continue;
    const path = join(root, name);
    try {
      const stat = lstatSync(path);
      if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid)) continue;
      rmSync(path, { recursive: true, force: true });
      removed += 1;
    } catch { /* another process swept it first */ }
  }
  return removed;
}

function defaultCapBytes(directory: string): number {
  try {
    const disk = statfsSync(directory);
    return Math.max(0, Math.min(DEFAULT_CAP_BYTES, Math.floor(disk.bavail * disk.bsize * FREE_DISK_SHARE)));
  } catch { return 0; }
}

type EntryHeader = Omit<DecodedSource, 'rgba'> & { readonly key: string; readonly rgbaBytes: number; readonly rgbaSha256: string };

function primitiveFields(source: DecodedSource): Record<string, string | number | boolean> | null {
  const fields: Record<string, string | number | boolean> = {};
  for (const [name, value] of Object.entries(source)) {
    if (name === 'rgba') continue;
    if (value === undefined) continue;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return null;
    if (typeof value === 'number' && !Number.isFinite(value)) return null;
    fields[name] = value;
  }
  return fields;
}

function openCache(directory: string, owner: boolean, capBytes: number): DecodedSourceCache {
  let closed = false;
  const entryPath = (key: string) => join(directory, `${key}${ENTRY_SUFFIX}`);
  const entries = () => readdirSync(directory).filter(name => name.endsWith(ENTRY_SUFFIX)).flatMap(name => {
    try {
      const stat = statSync(join(directory, name));
      return [{ name, size: stat.size, read: stat.mtimeMs === READ_MARK_MTIME, readAt: stat.atimeMs }];
    } catch { return []; }
  });

  /** Frees room for `incoming` bytes by evicting already-read entries, oldest first. Unread entries have a reader ahead. */
  const makeRoom = (incoming: number): boolean => {
    if (incoming > capBytes) return false;
    const present = entries();
    let used = present.reduce((sum, entry) => sum + entry.size, 0);
    if (used + incoming <= capBytes) return true;
    for (const entry of present.filter(item => item.read).sort((a, b) => a.readAt - b.readAt)) {
      try { unlinkSync(join(directory, entry.name)); used -= entry.size; } catch { /* already gone */ }
      if (used + incoming <= capBytes) return true;
    }
    return false;
  };

  return {
    directory, capBytes, owner,
    read(key, use) {
      if (closed) return null;
      const path = entryPath(key);
      let fd = -1;
      try {
        fd = openSync(path, 'r');
        const size = statSync(path).size;
        const prefix = Buffer.alloc(MAGIC.length + 4);
        if (readSync(fd, prefix, 0, prefix.length, 0) !== prefix.length || !prefix.subarray(0, MAGIC.length).equals(MAGIC)) return null;
        const headerBytes = prefix.readUInt32LE(MAGIC.length);
        if (headerBytes <= 0 || headerBytes > 1 << 20 || prefix.length + headerBytes > size) return null;
        const headerBuffer = Buffer.alloc(headerBytes);
        if (readSync(fd, headerBuffer, 0, headerBytes, prefix.length) !== headerBytes) return null;
        const { key: storedKey, rgbaBytes, rgbaSha256, ...fields } = JSON.parse(headerBuffer.toString('utf8')) as EntryHeader;
        if (storedKey !== key || !Number.isSafeInteger(rgbaBytes) || rgbaBytes !== fields.width * fields.height * 4) return null;
        if (prefix.length + headerBytes + rgbaBytes !== size) return null;
        // A fresh buffer the caller owns: nothing else holds a reference to it.
        const rgba = new Uint8Array(rgbaBytes);
        let offset = 0;
        while (offset < rgbaBytes) {
          const got = readSync(fd, rgba, offset, rgbaBytes - offset, prefix.length + headerBytes + offset);
          if (got <= 0) return null;
          offset += got;
        }
        if (createHash('sha256').update(rgba).digest('hex') !== rgbaSha256) return null;
        if (use === 'consume') { try { unlinkSync(path); } catch { /* evicted meanwhile; the pixels are already read */ } }
        else { try { utimesSync(path, new Date(), new Date(READ_MARK_MTIME)); } catch { /* still a hit */ } }
        return { ok: true, source: { ...(fields as Omit<DecodedSource, 'rgba'>), rgba } as DecodedSource };
      } catch { return null; }
      finally { if (fd >= 0) { try { closeSync(fd); } catch { /* nothing to release */ } } }
    },
    write(key, source) {
      if (closed) return false;
      const fields = primitiveFields(source);
      if (!fields) return false;
      const header: EntryHeader = { ...(fields as Omit<DecodedSource, 'rgba'>), key, rgbaBytes: source.rgba.byteLength,
        rgbaSha256: createHash('sha256').update(source.rgba).digest('hex') };
      const headerBuffer = Buffer.from(JSON.stringify(header), 'utf8');
      const prefix = Buffer.alloc(MAGIC.length + 4);
      MAGIC.copy(prefix);
      prefix.writeUInt32LE(headerBuffer.length, MAGIC.length);
      const total = prefix.length + headerBuffer.length + source.rgba.byteLength;
      const temporary = join(directory, `.${key}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
      let fd = -1;
      try {
        if (!makeRoom(total)) return false;
        fd = openSync(temporary, 'wx', 0o600);
        for (const part of [prefix, headerBuffer, source.rgba]) {
          let offset = 0;
          while (offset < part.byteLength) offset += writeSync(fd, part, offset, part.byteLength - offset);
        }
        closeSync(fd);
        fd = -1;
        renameSync(temporary, entryPath(key));
        return true;
      } catch {
        if (fd >= 0) { try { closeSync(fd); } catch { /* best effort */ } }
        try { unlinkSync(temporary); } catch { /* never created */ }
        return false;
      }
    },
    close() {
      if (closed) return;
      closed = true;
      if (owner) { try { rmSync(directory, { recursive: true, force: true }); } catch { /* temp cleaner will finish */ } }
    },
  };
}

/** Creates a private cache directory owned by this process. Tests pass a root and a cap. */
export function createDecodedSourceCache(options: { readonly root?: string; readonly capBytes?: number } = {}): DecodedSourceCache | null {
  const root = options.root ?? tmpdir();
  try {
    colourDecoderIdentity();
    sweepDeadDecodedSourceCaches(root);
    const directory = join(root, `${DIRECTORY_PREFIX}${process.pid}-${randomBytes(8).toString('hex')}`);
    mkdirSync(directory, { mode: 0o700 });
    const cache = openCache(directory, true, options.capBytes ?? defaultCapBytes(directory));
    if (cache.capBytes <= 0) { cache.close(); return null; }
    return cache;
  } catch { return null; }
}

/** Joins a parent's cache directory without owning it; the parent removes it. */
export function joinDecodedSourceCache(directory: string, capBytes?: number): DecodedSourceCache | null {
  try {
    colourDecoderIdentity();
    const stat = lstatSync(directory);
    const uid = process.getuid?.();
    if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid) || (stat.mode & 0o077) !== 0) return null;
    return openCache(directory, false, capBytes ?? defaultCapBytes(directory));
  } catch { return null; }
}

let active = undefined as DecodedSourceCache | null | undefined;
let exitHook = false;

/** Installs a cache for this process (tests), or clears it with null. Returns the previous one. */
export function setDecodedSourceCache(cache: DecodedSourceCache | null | undefined): DecodedSourceCache | null | undefined {
  const previous = active;
  active = cache;
  return previous;
}

/**
 * This process's cache: the parent's directory when forked from a run, else one this process creates on first use
 * and removes at exit. Off under Vitest (tests install one explicitly) and when the switch says `off`.
 */
export function activeDecodedSourceCache(): DecodedSourceCache | null {
  if (active !== undefined) return active;
  if (process.env[DECODED_SOURCE_CACHE_SWITCH_ENV] === 'off' || process.env.VITEST) return active = null;
  const inherited = process.env[DECODED_SOURCE_CACHE_ENV];
  if (inherited) return active = joinDecodedSourceCache(inherited);
  active = createDecodedSourceCache();
  if (active && !exitHook) {
    exitHook = true;
    const cache = active;
    process.once('exit', () => cache.close());
  }
  return active;
}

/** The environment a forked worker needs to share this process's cache; empty when there is none. */
export function decodedSourceCacheForkEnv(): Record<string, string> {
  const cache = activeDecodedSourceCache();
  return cache ? { [DECODED_SOURCE_CACHE_ENV]: cache.directory } : {};
}

/**
 * `decodeSourceSrgb` through the run's cache. A hit hands back a fresh buffer the caller owns; a miss (or no cache)
 * decodes exactly as before. `consume` marks the photo's last decode in a run: a hit removes the entry and a miss is
 * not stored.
 */
export async function decodeSourceSrgbCached(
  bytes: Uint8Array,
  getBrowserDecoder?: () => Promise<BrowserColorDecoder>,
  use: DecodedSourceCacheUse = 'share',
  cache: DecodedSourceCache | null = activeDecodedSourceCache(),
): Promise<DecodeResult> {
  if (!cache) return decodeSourceSrgb(bytes, getBrowserDecoder);
  let key = null as string | null;
  try { key = decodedSourceKey(bytes); } catch { return decodeSourceSrgb(bytes, getBrowserDecoder); }
  const hit = cache.read(key, use);
  if (hit) return hit;
  const decoded = await decodeSourceSrgb(bytes, getBrowserDecoder);
  if (decoded.ok && use === 'share') cache.write(key, decoded.source);
  return decoded;
}
