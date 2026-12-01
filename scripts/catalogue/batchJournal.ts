import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { canonical, hash } from './identity';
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

export async function batchRead(path: string): Promise<Buffer> {
  await batchInput(path);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await handle.stat()).isFile()) throw new Error('Expected a regular file: ' + path);
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false; throw error; }
}

export async function batchLock(root: string): Promise<() => Promise<void>> {
  const lockDir = join(root, '.batch-locks');
  await directory(lockDir);
  const name = process.pid + '-' + randomUUID();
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
    // Every contender claims its own file before listing the directory. A contender can
    // remove a dead owner's claim without racing to unlink a new owner's lock.
    for (const other of await readdir(lockDir)) {
      if (other === name) continue;
      const match = /^([1-9]\d*)-[\da-f-]{36}$/u.exec(other);
      if (!match || pidAlive(Number(match[1]))) throw new Error('Output is locked by another batch process');
      await unlink(join(lockDir, other)).catch(error => { if (!missing(error)) throw error; });
    }
  } catch (error) {
    await unlink(path);
    throw error;
  }
  return () => unlink(path);
}

export async function batchWrite(root: string, name: string, bytes: string | Uint8Array): Promise<void> {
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
  private tail: Promise<void> = Promise.resolve();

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
      journal.latest.set(row.key, row);
    }
    // An interrupted append has no newline and therefore commits no row.
    if (repair && end !== bytes.length) {
      const handle = await open(path, 'r+');
      try { await handle.truncate(end); await handle.sync(); }
      finally { await handle.close(); }
    }
    return journal;
  }

  rows(): IterableIterator<BatchRow<T>> { return this.latest.values(); }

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
      this.latest.set(row.key, row);
    });
    this.tail = write;
    return write;
  }

  async run(key: string, inputSha256: string | null, configSha256: string, stage: string, work: () => Promise<{
    outputs: readonly BatchArtifact[]; status: BatchRow<T>['status']; reason: string | null; result: T;
  }>, resume = true): Promise<BatchRow<T>> {
    const retained = resume && await this.reuse(key, inputSha256, configSha256);
    if (retained) return retained;
    const start = performance.now();
    const receipt = { key, inputSha256, configSha256, stage };
    const value = await work().catch(error => {
      if (environmentError(error) || (error as Error | null)?.name === 'AbortError') throw error;
      return { outputs: [], status: 'failed' as const, reason: message(error), result: null };
    });
    const row: BatchRow<T> = { ...receipt, ...value, durationMs: performance.now() - start };
    await this.append(row);
    return row;
  }
}

export async function withBatchJournal<T, R>(
  root: string, binding: unknown, resume: boolean, work: (journal: BatchJournal<T>) => Promise<R>,
): Promise<R> {
  await mkdir(dirname(root), { recursive: true });
  try { await mkdir(root); }
  catch (error) {
    if (!resume || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const release = await batchLock(root);
  try {
    const marker = join(root, 'batch-run.json');
    const expected = json(binding);
    const actual = await batchRead(marker).catch(error => { if (!missing(error)) throw error; });
    if (actual) {
      if (actual.toString() !== expected) throw new Error('Output belongs to a different batch. Use a fresh directory.');
    } else {
      const entries = await readdir(root);
      if (entries.some(name => name !== '.batch-locks' && name !== '.batch-pending')) {
        throw new Error('Output has no batch ownership record. Use a fresh directory.');
      }
      await batchWrite(root, 'batch-run.json', expected);
    }
    await clearPendingBatchWrites(root);
    return await work(await BatchJournal.read<T>(root));
  } finally {
    await release();
  }
}
