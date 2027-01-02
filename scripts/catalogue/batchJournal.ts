import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { canonical, hash } from './identity';
import { CatalogueUsageError } from './spec';
import { directory, environmentError, inside, json, message, outputPath } from './storage';

export interface BatchArtifact { path: string; sha256: string }
export interface BatchRow<T> {
  key: string;
  inputSha256: string | null;
  configSha256: string;
  stage: string;
  status: 'completed' | 'abstained' | 'failed';
  durationMs: number;
  reason: string | null;
  outputs: readonly BatchArtifact[];
  result: T | null;
  /** Fresh workers this photo needed because one died on it; absent when none did. */
  retries?: number;
}

export const batchDigest = (value: unknown): string => hash(canonical(value));
export const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';

export function refuseHeldOutPath(path: string): string {
  if (/holdout|heldout/iu.test(path)) throw new Error('Batch processing refuses held-out paths');
  return path;
}

export async function batchInput(path: string): Promise<string> {
  return refuseHeldOutPath(await realpath(refuseHeldOutPath(path)));
}

export async function batchRead(path: string, maxBytes?: number): Promise<Buffer> {
  await batchInput(path);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('Expected a regular file: ' + path);
    if (maxBytes === undefined) return await handle.readFile();
    if (info.size > maxBytes) throw new Error('Batch file exceeds its size limit: ' + path);
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new Error('Batch file changed during the read: ' + path);
    return bytes.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    throw error;
  }
}

const PROCESS_START_SLACK_MS = 60_000;

// Uses process start time rather than a heartbeat because system sleep stalls heartbeats and would admit a second live writer.
// Anything unknown counts as held.
async function numberReused(pid: number, lock: string): Promise<boolean> {
  const info = await lstat(lock).catch(error => { if (!missing(error)) throw error; });
  if (!info) return true;
  const text = await new Promise<string>(done => {
    execFile('ps', ['-o', 'lstart=', '-p', String(pid)], { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, timeout: 10_000 },
      (error, stdout) => done(error ? '' : stdout.trim()));
  });
  const started = text ? Date.parse(text + ' UTC') : NaN;
  return started > info.mtimeMs + PROCESS_START_SLACK_MS;
}

const LOCKS = '.batch-locks';
const CLAIM = /^([1-9]\d*)-[\da-f-]{36}(?:\.([\da-f]{12}))?$/u, OTHER_MAC_MS = 24 * 3_600_000;
const CONTEST_WAIT_MS = 1_500, CONTEST_STEP_MS = 20, CONTEST_FRESH_MS = 2_000;
const heldHere = new Set<string>();
const claimant = (name: string): number | undefined => { const match = CLAIM.exec(name); return match ? Number(match[1]) : undefined; };
/** Tells this computer from another one that writes to the same folder, and nothing else of it. */
let mark: Promise<string> | undefined;
export const machineMark = (): Promise<string> => mark ??= new Promise(done => {
  const end = (said: string): void => { done(createHash('sha256').update(`creative-gates-lock ${/"IOPlatformUUID" = "([^"]+)"/u.exec(said)?.[1] ?? hostname()}`).digest('hex').slice(0, 12)); };
  if (process.platform === 'darwin') execFile('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { timeout: 10_000 }, (error, said) => { end(error ? '' : said); }); else end('');
});
/** `claim`: a file or folder that the process made when it began. The number of a process says nothing on another computer: a claim from there holds for a day. */
export async function stillHeld(pid: number, claim: string): Promise<boolean> {
  const by = CLAIM.exec(basename(claim))?.[2];
  if (by === undefined || by === await machineMark()) return pidAlive(pid) && !await numberReused(pid, claim);
  const info = await lstat(claim).catch(error => { if (!missing(error)) throw error; });
  return info !== undefined && Date.now() - info.mtimeMs < OTHER_MAC_MS;
}

export async function heldClaims(root: string): Promise<{ readonly pid: number; readonly path: string }[]> {
  const lockDir = join(root, LOCKS), holders: { pid: number; path: string }[] = [];
  for (const name of await readdir(lockDir).catch(error => { if (!missing(error)) throw error; return []; })) {
    const pid = claimant(name);
    if (pid !== undefined && await stillHeld(pid, join(lockDir, name))) holders.push({ pid, path: join(lockDir, name) });
  }
  return holders;
}
export const whoHolds = async (root: string): Promise<number[]> => (await heldClaims(root)).map(({ pid }) => pid);

export async function batchLock(root: string): Promise<() => Promise<void>> {
  const lockDir = join(root, LOCKS);
  await directory(lockDir);
  const name = `${process.pid}-${randomUUID()}.${await machineMark()}`;
  const path = join(lockDir, name);
  await (await open(path, 'wx')).close();
  try {
    const legacy = await batchRead(join(root, 'catalogue.lock')).catch(error => { if (!missing(error)) throw error; });
    if (legacy) {
      const { pid } = JSON.parse(legacy.toString('utf8')) as { pid?: unknown };
      if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid < 1 || pidAlive(pid)) {
        throw new Error('Output is locked by a legacy catalogue process');
      }
    }
    // Claim this contender's lock file before listing the directory so removing a dead claim cannot race to unlink a new owner's lock.
    const myMtime = (await lstat(path)).mtimeMs;
    const deadline = Date.now() + CONTEST_WAIT_MS;
    for (;;) {
      let retry = false;
      for (const other of await readdir(lockDir)) {
        if (other === name) continue;
        const otherPath = join(lockDir, other);
        const pid = claimant(other);
        if (pid !== undefined && !(await stillHeld(pid, otherPath))) {
          await unlink(otherPath).catch(error => { if (!missing(error)) throw error; });
          continue;
        }
        const otherInfo = await lstat(otherPath).catch(error => { if (!missing(error)) throw error; });
        if (!otherInfo) continue;
        if (
          pid !== undefined
          && !heldHere.has(resolve(otherPath))
          && name < other
          && Math.abs(otherInfo.mtimeMs - myMtime) <= CONTEST_FRESH_MS
          && Date.now() < deadline
        ) {
          await new Promise<void>(done => { setTimeout(done, CONTEST_STEP_MS); });
          retry = true;
          break;
        }
        throw new CatalogueUsageError('--out is locked by another run' + (pid === undefined ? '' : ` (process ${pid})`)
          + '. Wait for it to finish or use another --out. If no run is active, delete ' + otherPath);
      }
      if (!retry) break;
    }
  } catch (error) {
    await unlink(path).catch(err => { if (!missing(err)) throw err; });
    throw error;
  }
  const key = resolve(path);
  heldHere.add(key);
  return async () => {
    heldHere.delete(key);
    await unlink(path).catch(error => { if (!missing(error)) throw error; });
  };
}

export async function batchWrite(root: string, name: string, bytes: string | Uint8Array, beforeReplace?: () => Promise<void>): Promise<void> {
  const path = resolve(root, refuseHeldOutPath(name));
  if (!inside(root, path) || path === root || await realpath(dirname(path)) !== dirname(path)) {
    throw new Error('Unsafe batch output path: ' + name);
  }
  const staging = join(root, '.batch-pending');
  await directory(staging);
  const pending = join(staging, randomUUID());
  const handle = await open(pending, 'wx');
  try {
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    await beforeReplace?.();
    await rename(pending, path);
  } finally {
    await unlink(pending).catch(error => { if (!missing(error)) throw error; });
  }
}

export async function clearPendingBatchWrites(root: string): Promise<void> {
  const staging = join(root, '.batch-pending');
  await directory(staging);
  for (const entry of await readdir(staging, { withFileTypes: true })) {
    if (entry.isFile() && /^[\da-f-]{36}$/u.test(entry.name)) await unlink(join(staging, entry.name));
  }
}

const CHECKPOINT_DIRECTORY = '.separation-checkpoints';
const CHECKPOINT_NAME = /^[a-f0-9]{64}\.bin$/u;
const MAX_CHECKPOINT_BYTES = 64 * 1024 ** 2;
const MAX_CHECKPOINT_PAYLOAD = 192 * 1024 ** 2;
const CAMPAIGN_CHECKPOINT_BYTES = 256 * 1024 ** 2;
const DIGEST_BYTES = 32;

export class SeparationCheckpoints {
  private usedBytes: number | undefined;

  constructor(private readonly root: string) {}

  async read(key: string): Promise<unknown> {
    const name = key + '.bin';
    if (!CHECKPOINT_NAME.test(name)) return;
    const path = join(this.root, CHECKPOINT_DIRECTORY, name);
    try {
      if (await batchInput(path) !== path) return;
      const bytes = await batchRead(path, MAX_CHECKPOINT_BYTES);
      if (bytes.length <= DIGEST_BYTES) return;
      const payload = bytes.subarray(DIGEST_BYTES);
      if (hash(payload) !== bytes.subarray(0, DIGEST_BYTES).toString('hex')) return;
      const envelope = deserialize(inflateRawSync(payload, { maxOutputLength: MAX_CHECKPOINT_PAYLOAD })) as
        { key?: unknown; value?: unknown } | null;
      if (envelope?.key === key) return envelope.value;
    } catch {
      // A cache miss still runs the authoritative separation and qualification.
    }
  }

  async write(key: string, value: unknown): Promise<void> {
    const name = key + '.bin';
    if (!CHECKPOINT_NAME.test(name)) return;
    const cache = join(this.root, CHECKPOINT_DIRECTORY);
    try {
      await directory(cache);
      if (this.usedBytes === undefined) {
        let used = 0;
        for (const entry of await readdir(cache, { withFileTypes: true })) {
          if (entry.isFile() && CHECKPOINT_NAME.test(entry.name)) used += (await lstat(join(cache, entry.name))).size;
        }
        this.usedBytes = used;
      }
      if (this.usedBytes >= CAMPAIGN_CHECKPOINT_BYTES) return;
      const raw = serialize({ key, value });
      if (raw.length > MAX_CHECKPOINT_PAYLOAD) return;
      const payload = deflateRawSync(raw, { level: 1 });
      const size = DIGEST_BYTES + payload.length;
      if (size > MAX_CHECKPOINT_BYTES || this.usedBytes + size > CAMPAIGN_CHECKPOINT_BYTES) return;
      const previous = await lstat(join(cache, name)).catch(error => { if (!missing(error)) throw error; });
      if (previous && !previous.isFile()) return;
      await batchWrite(this.root, join(CHECKPOINT_DIRECTORY, name), Buffer.concat([Buffer.from(hash(payload), 'hex'), payload], size));
      this.usedBytes += size - (previous?.size ?? 0);
    } catch {
      // Failure to save optional scratch data cannot withhold a candidate.
    }
  }
}

export function batchJson(root: string, name: string, value: unknown): Promise<void> {
  return batchWrite(root, name, json(value));
}

export async function batchArtifact(root: string, name: string): Promise<BatchArtifact> {
  const path = resolve(root, name);
  if (!inside(root, path) || await batchInput(path) !== path || !(await lstat(path)).isFile()) {
    throw new Error('Unsafe batch artifact: ' + name);
  }
  return { path: name, sha256: hash(await batchRead(path)) };
}

export async function verifyBatchArtifacts(root: string, artifacts: readonly BatchArtifact[]): Promise<boolean> {
  for (const artifact of artifacts) {
    const actual = await batchArtifact(root, artifact.path).catch(() => null);
    if (!actual || actual.sha256 !== artifact.sha256) return false;
  }
  return true;
}

export async function batchOutputRoot(path: string, source: string): Promise<string> {
  const root = refuseHeldOutPath(await outputPath(refuseHeldOutPath(path)));
  if (inside(source, root) || inside(root, source)) throw new Error('Output must be separate from input');
  return root;
}

export class BatchJournal<T> {
  private readonly latest = new Map<string, BatchRow<T>>();
  private readonly makers = new Map<string, string>();
  private tail: Promise<void> = Promise.resolve();
  stopping: { beforePhoto(): void; afterPhoto(failed: boolean): void } = { beforePhoto: () => {}, afterPhoto: () => {} };

  private constructor(private readonly root: string) {}

  static async read<T>(root: string, repair = true): Promise<BatchJournal<T>> {
    const journal = new BatchJournal<T>(root);
    const path = join(root, 'rows.ndjson');
    const info = await lstat(path).catch(error => { if (!missing(error)) throw error; });
    if (!info) return journal;
    if (!info.isFile()) throw new Error('Unsafe batch journal');
    const bytes = await readFile(path);
    const end = bytes.lastIndexOf(10) + 1;
    for (const line of bytes.subarray(0, end).toString('utf8').split('\n')) {
      if (!line) continue;
      const row = JSON.parse(line) as BatchRow<T>;
      if (typeof row.key !== 'string' || typeof row.configSha256 !== 'string' || !Array.isArray(row.outputs)) {
        throw new Error('Invalid batch journal row');
      }
      journal.keep(row);
    }
    if (repair && end !== bytes.length) {
      const handle = await open(path, 'r+');
      try { await handle.truncate(end); await handle.sync(); }
      finally { await handle.close(); }
    }
    return journal;
  }

  private keep(row: BatchRow<T>): void {
    this.latest.set(row.key, row);
    for (const output of row.outputs) this.makers.set(output.path + '\n' + output.sha256, row.key);
  }

  rows(): IterableIterator<BatchRow<T>> { return this.latest.values(); }

  maker(path: string, sha256: string): string | undefined { return this.makers.get(path + '\n' + sha256); }

  async reuse(key: string, inputSha256: string | null, configSha256: string): Promise<BatchRow<T> | undefined> {
    const row = this.latest.get(key);
    if (!row || !inputSha256 || row.inputSha256 !== inputSha256 || row.configSha256 !== configSha256 || row.status === 'failed') return;
    if (await verifyBatchArtifacts(this.root, row.outputs)) return row;
  }

  append(row: BatchRow<T>): Promise<void> {
    const write = this.tail.then(async () => {
      const handle = await open(join(this.root, 'rows.ndjson'), constants.O_CREAT | constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
      try { await handle.writeFile(JSON.stringify(row) + '\n'); await handle.sync(); }
      finally { await handle.close(); }
      this.keep(row);
    });
    this.tail = write;
    return write;
  }

  async run(key: string, inputSha256: string | null, configSha256: string, stage: string, work: () => Promise<{
    outputs: readonly BatchArtifact[]; status: BatchRow<T>['status']; reason: string | null; result: T | null;
  }>, resume = true): Promise<BatchRow<T>> {
    this.stopping.beforePhoto();
    const retained = resume && await this.reuse(key, inputSha256, configSha256);
    if (retained) return retained;
    const start = performance.now();
    const receipt = { key, inputSha256, configSha256, stage };
    const value = await work().catch(error => {
      if (environmentError(error) || (error as Error | null)?.name === 'AbortError') throw error;
      return { outputs: [], status: 'failed' as const, reason: message(error), result: null };
    });
    this.stopping.afterPhoto(value.status === 'failed');
    const row: BatchRow<T> = { ...receipt, ...value, durationMs: performance.now() - start };
    await this.append(row);
    return row;
  }
}

async function refuseForeignFiles(root: string): Promise<void> {
  const own = new Set(['batch-run.json', LOCKS, '.batch-pending', '.DS_Store']);
  const names = await readdir(root);
  const foreign = names.includes('batch-run.json') ? undefined : names.find(name => !own.has(name));
  if (foreign === undefined) return;
  throw new CatalogueUsageError(`--out already holds files that no run made (for example ${foreign}). Nothing in it was changed. `
    + `Use a new or empty folder, for example --out ${JSON.stringify(join(root, 'gimpshop-run'))}. `
    + 'Once a run has started in a folder, other files may be added beside its own.');
}

export async function withBatchJournal<T, R>(
  root: string, binding: unknown, resume: boolean, work: (journal: BatchJournal<T>) => Promise<R>,
): Promise<R> {
  await mkdir(dirname(root), { recursive: true });
  try { await mkdir(root); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (!(await lstat(root)).isDirectory()) throw new CatalogueUsageError('--out is a file, not a folder: ' + root);
    if (!resume) throw new CatalogueUsageError('--out already exists: ' + root + '. Add --resume to continue it, or use another --out.');
  }
  // Run before acquiring the lock so a refused foreign folder is left untouched.
  await refuseForeignFiles(root);
  const release = await batchLock(root);
  try {
    const marker = join(root, 'batch-run.json');
    const expected = json(binding);
    const actual = await batchRead(marker).catch(error => { if (!missing(error)) throw error; });
    if (actual) {
      if (actual.toString() !== expected) {
        throw new CatalogueUsageError('--out holds a run of a different command or photo folder. Use another --out: ' + root);
      }
    } else {
      await refuseForeignFiles(root);
      await batchWrite(root, 'batch-run.json', expected);
    }
    await clearPendingBatchWrites(root);
    return await work(await BatchJournal.read<T>(root));
  } finally {
    await release();
  }
}
