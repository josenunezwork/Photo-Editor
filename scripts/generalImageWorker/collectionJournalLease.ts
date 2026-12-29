/**
 * Crash-safe lock, segment discovery, and explicit set-aside helpers for the durable collection journal.
 * Every failure carries a closed reason (`full`, `damaged`, `in-use`) and never exposes host paths or raw errors.
 */
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, readdir, readFile, rename, rmdir, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import type { CollectionJournalProblemKind } from '@/lib/automation/generalImage/collectionJournalProblem';
import { isRecord } from '@/lib/guards';

export const COLLECTION_JOURNAL_MAX_SEGMENTS = 1024;

export class CollectionJournalError extends Error {
  readonly reason: CollectionJournalProblemKind;
  readonly truncatedTail: boolean;
  constructor(reason: CollectionJournalProblemKind = 'damaged', truncatedTail = false) {
    super('Collection journal is unavailable or invalid.');
    this.name = 'CollectionJournalError';
    this.reason = reason;
    this.truncatedTail = truncatedTail;
  }
}

export const journalFault = (reason: CollectionJournalProblemKind = 'damaged', truncatedTail = false): CollectionJournalError =>
  new CollectionJournalError(reason, truncatedTail);

export function collectionJournalErrorReason(error: unknown): CollectionJournalProblemKind | null {
  return error instanceof CollectionJournalError ? error.reason : null;
}

export function errorCode(error: unknown): string | undefined {
  return isRecord(error) && typeof error.code === 'string' ? error.code : undefined;
}

const opaque = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const integer = (value: unknown, maximum = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum;
const keys = (value: Record<string, unknown>, expected: readonly string[]) =>
  Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));

export interface JournalLease { readonly pid: number; readonly token: string }

export async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}

const PROCESS_START_SLACK_MS = 60_000;

/**
 * A process that started after the lock was written cannot have written it: the engine was killed, or the computer
 * restarted, and its number went to another program. Anything unknown counts as held.
 */
async function isHeld(pid: number, leasePath: string): Promise<boolean> {
  try { process.kill(pid, 0); }
  catch (error) {
    if (errorCode(error) === 'ESRCH') return false;
    if (errorCode(error) !== 'EPERM') throw journalFault('damaged');
  }
  const { mtimeMs } = await lstat(leasePath);
  const started = pid === process.pid
    ? Date.now() - process.uptime() * 1000
    : await new Promise<number>(done => {
      try {
        execFile('ps', ['-o', 'lstart=', '-p', String(pid)], { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, timeout: 10_000 }, (error, stdout) => {
          const text = error ? '' : stdout.trim();
          done(text ? Date.parse(`${text} UTC`) : NaN);
        });
      } catch { done(NaN); }
    });
  return !(started > mtimeMs + PROCESS_START_SLACK_MS);
}

export async function readLease(path: string): Promise<JournalLease> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0 || stat.size > 256) throw journalFault('damaged');
  let value: unknown;
  try { value = JSON.parse(await readFile(path, 'utf8')); } catch { throw journalFault('damaged'); }
  if (!isRecord(value) || !keys(value, ['pid', 'token']) || !integer(value.pid) || value.pid < 1 || !opaque(value.token)) throw journalFault('damaged');
  return { pid: value.pid, token: value.token };
}

type LeaseFileState = Readonly<{ kind: 'absent' } | { kind: 'empty'; dev: number; ino: number } | { kind: 'live'; lease: JournalLease } | { kind: 'dead'; lease: JournalLease }>;

async function inspectLeaseFile(path: string): Promise<LeaseFileState> {
  let stat;
  try { stat = await lstat(path); } catch (error) {
    if (errorCode(error) === 'ENOENT') return { kind: 'absent' };
    throw journalFault('damaged');
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256) throw journalFault('damaged');
  if (stat.size === 0) return { kind: 'empty', dev: stat.dev, ino: stat.ino };
  const lease = await readLease(path);
  return await isHeld(lease.pid, path) ? { kind: 'live', lease } : { kind: 'dead', lease };
}

const isLockEntryName = (name: string): boolean =>
  name === 'owner' || name === 'reclaim' || /^owner-staging-[A-Za-z0-9_-]{1,128}$/.test(name) || /^takeover-[A-Za-z0-9_-]{1,128}$/.test(name);

async function writeLeaseFile(filePath: string, lease: JournalLease): Promise<void> {
  const handle = await open(filePath, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(lease)); await handle.sync(); }
  catch (error) { await handle.close().catch(() => undefined); await unlink(filePath).catch(() => undefined); throw error; }
  await handle.close();
}

async function unlinkIfPresent(filePath: string): Promise<void> {
  try { await unlink(filePath); } catch (error) { if (errorCode(error) !== 'ENOENT') throw error; }
}

/**
 * Acquires the exclusive directory lease. Recovers safely from an empty `owner` file or a process that stopped while
 * reclaiming a dead lock, while refusing any live owner or live takeover as `in-use`.
 */
export async function acquireJournalLease(path: string): Promise<() => Promise<void>> {
  const ownerPath = `${path}/owner`;
  let ownerlessDirectory: { readonly dev: number; readonly ino: number } | null = null;
  try { await mkdir(path, { mode: 0o700 }); }
  catch (error) {
    if (errorCode(error) !== 'EEXIST') throw journalFault('damaged');
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw journalFault('damaged');
    const entries = await readdir(path);
    // An empty directory has no lease; contenders still compete through exclusive owner creation.
    if (entries.length === 0) {
      try { await lstat(ownerPath); throw journalFault('in-use'); }
      catch (err) { if (errorCode(err) !== 'ENOENT') throw err instanceof CollectionJournalError ? err : journalFault('damaged'); }
      ownerlessDirectory = stat;
    } else {
      if (!entries.every(isLockEntryName)) throw journalFault('damaged');
      const states = new Map<string, LeaseFileState>();
      for (const entry of entries) {
        const state = await inspectLeaseFile(`${path}/${entry}`);
        if (state.kind === 'live') throw journalFault('in-use');
        states.set(entry, state);
      }
      const reclaimPath = `${path}/reclaim`;
      const myToken = randomUUID();
      const myLease: JournalLease = { pid: process.pid, token: myToken };
      let guardPath: string;
      if (entries.length === 1 && entries[0] === 'owner') {
        const ownerBefore = states.get('owner')!;
        try { await writeLeaseFile(reclaimPath, myLease); }
        catch (err) { throw errorCode(err) === 'EEXIST' ? journalFault('in-use') : journalFault('damaged'); }
        guardPath = reclaimPath;
        try {
          const ownerNow = await inspectLeaseFile(ownerPath);
          if (ownerNow.kind === 'live') throw journalFault('in-use');
          if (ownerBefore.kind === 'empty') {
            // A racing writer that populated the empty file before we took `reclaim` owns it now.
            if (ownerNow.kind !== 'empty' || ownerNow.dev !== ownerBefore.dev || ownerNow.ino !== ownerBefore.ino) throw journalFault('in-use');
          } else if (ownerBefore.kind === 'dead') {
            if (ownerNow.kind !== 'dead' || ownerNow.lease.token !== ownerBefore.lease.token || ownerNow.lease.pid !== ownerBefore.lease.pid) throw journalFault('in-use');
          }
          await unlinkIfPresent(ownerPath);
        } catch (err) { await unlinkIfPresent(guardPath).catch(() => undefined); throw err; }
      } else {
        // A prior takeover or staged owner creation stopped mid-way; claim the cleanup slot atomically.
        if (entries.includes('reclaim')) {
          guardPath = `${path}/takeover-${myToken}`;
          try { await rename(reclaimPath, guardPath); }
          catch (err) { throw errorCode(err) === 'ENOENT' ? journalFault('in-use') : journalFault('damaged'); }
        } else {
          guardPath = reclaimPath;
          try { await writeLeaseFile(guardPath, myLease); }
          catch (err) { throw errorCode(err) === 'EEXIST' ? journalFault('in-use') : journalFault('damaged'); }
        }
        try {
          const guardName = basename(guardPath);
          const currentEntries = await readdir(path);
          if (!currentEntries.every(isLockEntryName)) throw journalFault('damaged');
          for (const entry of currentEntries) {
            if (entry === guardName) continue;
            const state = await inspectLeaseFile(`${path}/${entry}`);
            if (state.kind === 'live') throw journalFault('in-use');
          }
          for (const entry of currentEntries) {
            if (entry === guardName) continue;
            await unlinkIfPresent(`${path}/${entry}`);
          }
        } catch (err) { await unlinkIfPresent(guardPath).catch(() => undefined); throw err; }
      }
      await unlinkIfPresent(guardPath);
      try { await rmdir(path); } catch (err) { throw errorCode(err) === 'ENOTEMPTY' || errorCode(err) === 'EEXIST' ? journalFault('in-use') : journalFault('damaged'); }
      try { await mkdir(path, { mode: 0o700 }); } catch (err) { throw errorCode(err) === 'EEXIST' ? journalFault('in-use') : journalFault('damaged'); }
    }
  }
  const verifyOwnerlessDirectory = async () => {
    if (!ownerlessDirectory) return;
    const current = await lstat(path);
    if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== ownerlessDirectory.dev || current.ino !== ownerlessDirectory.ino) throw journalFault('in-use');
  };
  await verifyOwnerlessDirectory();
  const lease: JournalLease = { pid: process.pid, token: randomUUID() };
  // Stage and fsync the lease before linking to `owner`, so a crash never exposes a 0-byte `owner` file.
  const stagingPath = `${path}/owner-staging-${lease.token}`;
  await writeLeaseFile(stagingPath, lease);
  try { await link(stagingPath, ownerPath); }
  catch (error) {
    await unlinkIfPresent(stagingPath).catch(() => undefined);
    throw errorCode(error) === 'EEXIST' ? journalFault('in-use') : journalFault('damaged');
  }
  await unlinkIfPresent(stagingPath);
  await syncDirectory(path); await syncDirectory(dirname(path));
  await verifyOwnerlessDirectory();
  if (ownerlessDirectory) {
    const entries = await readdir(path);
    if (entries.length !== 1 || entries[0] !== 'owner') throw journalFault('in-use');
    const current = await readLease(ownerPath);
    if (current.token !== lease.token || current.pid !== lease.pid) throw journalFault('in-use');
  }
  return async () => {
    const current = await readLease(ownerPath);
    if (current.token !== lease.token || current.pid !== lease.pid) throw journalFault('damaged');
    await unlink(ownerPath); await rmdir(path); await syncDirectory(dirname(path));
  };
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Discovers contiguous journal segments (`<base>`, `<base>.2`, `<base>.3`, ...).
 * Missing segments in the middle or a missing first segment fail closed as `damaged`.
 */
export async function discoverJournalSegments(operatorFilePath: string): Promise<readonly string[]> {
  const directory = dirname(operatorFilePath), base = basename(operatorFilePath);
  const pattern = new RegExp(`^${escapeRegex(base)}\\.([2-9]\\d*|1\\d+)$`);
  const entries = await readdir(directory);
  const numbers: number[] = [];
  for (const entry of entries) {
    const match = pattern.exec(entry);
    if (!match) continue;
    const num = Number(match[1]);
    if (!Number.isSafeInteger(num) || num < 2) throw journalFault('damaged');
    numbers.push(num);
  }
  numbers.sort((a, b) => a - b);
  for (let i = 0; i < numbers.length; i += 1) {
    if (numbers[i] !== i + 2) throw journalFault('damaged');
  }
  if (numbers.length > 0) {
    try {
      const first = await lstat(operatorFilePath);
      if (!first.isFile() || first.isSymbolicLink()) throw journalFault('damaged');
    } catch (error) { throw error instanceof CollectionJournalError ? error : journalFault('damaged'); }
  }
  if (1 + numbers.length > COLLECTION_JOURNAL_MAX_SEGMENTS) throw journalFault('full');
  return [operatorFilePath, ...numbers.map(num => join(directory, `${base}.${num}`))];
}

/**
 * Moves the damaged journal file and any numbered segments aside unchanged, in the same private directory.
 * Refuses symlinks or directories so only regular journal files are ever renamed.
 */
export async function moveDamagedJournalFilesAside(operatorFilePath: string): Promise<readonly string[]> {
  const directory = dirname(operatorFilePath), base = basename(operatorFilePath);
  const segmentPattern = new RegExp(`^${escapeRegex(base)}\\.\\d+$`);
  const entries = await readdir(directory);
  const targets: string[] = [];
  for (const entry of entries) {
    if (entry === base || segmentPattern.test(entry)) {
      const fullPath = join(directory, entry);
      const stat = await lstat(fullPath);
      if (!stat.isFile() || stat.isSymbolicLink()) throw journalFault('damaged');
      targets.push(fullPath);
    }
  }
  targets.sort();
  const suffix = `damaged-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const archived: string[] = [];
  for (const source of targets) {
    const dest = `${source}.${suffix}`;
    try { await lstat(dest); throw journalFault('damaged'); }
    catch (error) { if (errorCode(error) !== 'ENOENT') throw error instanceof CollectionJournalError ? error : journalFault('damaged'); }
    await rename(source, dest);
    archived.push(dest);
  }
  if (archived.length > 0) await syncDirectory(directory);
  return Object.freeze(archived);
}
