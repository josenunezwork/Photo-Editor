import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { GeneralImageSchedulerBusyError } from './serviceScheduler';
import { SamCleanupUncertainError } from './samCleanup';

export const MAX_WORKER_COMPUTE_SLOTS = 128;
export const WORKER_COMPUTE_STATUS = 'general-image-compute-pool-v1';
const MAX_COMPUTE_WAITERS = 1024;
const POLL_MS = 20;
export const defaultWorkerComputeSlots = (): number =>
  Math.min(MAX_WORKER_COMPUTE_SLOTS, Math.max(1, Math.floor(availableParallelism() * 2 / 3)));

export type WorkerComputeKind = 'raster' | 'docker' | 'sam';
export interface WorkerComputeStatus {
  readonly slots: number;
  readonly inUse: number;
  readonly queued: number;
  readonly unreconciled: number;
}

export class WorkerComputeCleanupUncertainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerComputeCleanupUncertainError';
  }
}

interface WorkerComputePoolOptions {
  readonly slots?: number;
  readonly database?: string;
  readonly namespace?: string;
}

function processExists(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

/** SQLite serializes admission across worker processes. The oldest committed ticket gets the next available slot. */
export class WorkerComputePool {
  readonly slots: number;
  private readonly db: DatabaseSync;
  private readonly owner = randomUUID();
  private readonly namespace: string;
  private lastSweep = -Infinity;

  constructor({ slots, database = ':memory:', namespace = 'local' }: WorkerComputePoolOptions = {}) {
    if (slots !== undefined && (!Number.isSafeInteger(slots) || slots < 1 || slots > MAX_WORKER_COMPUTE_SLOTS)) {
      throw new RangeError('Invalid --compute-slots value.');
    }
    this.namespace = namespace;
    this.db = new DatabaseSync(database, { timeout: 1000 });
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), slots INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS workers (id TEXT PRIMARY KEY, pid INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS tickets (
          id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, namespace TEXT NOT NULL,
          kind TEXT NOT NULL, state TEXT NOT NULL, external_pid INTEGER
        );
        CREATE INDEX IF NOT EXISTS tickets_state_id ON tickets (state, id);
        CREATE INDEX IF NOT EXISTS tickets_owner ON tickets (owner);
      `);
      this.slots = this.transaction(() => {
        this.sweepDeadWorkers();
        const configured = this.db.prepare('SELECT slots FROM settings WHERE id = 1').get();
        const occupied = this.db.prepare('SELECT 1 FROM workers UNION ALL SELECT 1 FROM tickets LIMIT 1').get();
        const limit = occupied ? Number(configured?.slots) : slots ?? defaultWorkerComputeSlots();
        if (occupied && slots !== undefined && slots !== limit) throw new Error('Running image workers use a different --compute-slots limit.');
        this.db.prepare('INSERT OR REPLACE INTO settings VALUES (1, ?)').run(limit);
        this.db.prepare('INSERT INTO workers VALUES (?, ?)').run(this.owner, process.pid);
        return limit;
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  status(): WorkerComputeStatus {
    const count = this.db.prepare(`
      SELECT count(*) FILTER (WHERE state != 'queued') AS inUse,
             count(*) FILTER (WHERE state = 'queued') AS queued,
             count(*) FILTER (WHERE state = 'uncertain' OR (state = 'active' AND workers.id IS NULL)) AS unreconciled
      FROM tickets LEFT JOIN workers ON workers.id = tickets.owner
    `);
    this.maybeSweep();
    const counts = count.get()!;
    return { slots: this.slots, inUse: Number(counts.inUse), queued: Number(counts.queued), unreconciled: Number(counts.unreconciled) };
  }

  async run<T>(kind: WorkerComputeKind, signal: AbortSignal, operation: () => T | Promise<T>): Promise<T> {
    signal.throwIfAborted();
    this.maybeSweep();
    const id = this.transaction(() => {
      const pending = this.db.prepare("SELECT count(*) AS total FROM tickets WHERE state = 'queued'").get()!;
      if (Number(pending.total) >= MAX_COMPUTE_WAITERS) throw new GeneralImageSchedulerBusyError('compute');
      return this.db.prepare("INSERT INTO tickets (owner, namespace, kind, state) VALUES (?, ?, ?, 'queued')")
        .run(this.owner, this.namespace, kind).lastInsertRowid;
    });
    let uncertain = false;
    try {
      while (!this.enter(id)) {
        await delay(POLL_MS, undefined, { signal });
        this.maybeSweep();
      }
      signal.throwIfAborted();
      return await operation();
    } catch (error) {
      uncertain = error instanceof WorkerComputeCleanupUncertainError || error instanceof SamCleanupUncertainError;
      throw error;
    } finally {
      // A running operation returns only after work has drained. Aborting a caller cannot release work still on the host.
      if (uncertain) this.db.prepare("UPDATE tickets SET state = 'uncertain' WHERE id = ?").run(id);
      else this.db.prepare('DELETE FROM tickets WHERE id = ?').run(id);
    }
  }

  private enter(id: number | bigint): boolean {
    // One statement makes the capacity test and FIFO promotion atomic across processes.
    const promoted = this.db.prepare(`
      UPDATE tickets SET state = 'active'
      WHERE id = ? AND state = 'queued'
        AND NOT EXISTS (SELECT 1 FROM tickets WHERE state = 'queued' AND id < ?)
        AND (SELECT count(*) FROM tickets WHERE state != 'queued') < ?
    `).run(id, id, this.slots);
    return promoted.changes === 1;
  }

  private transaction<T>(callback: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private maybeSweep(): void {
    if (performance.now() - this.lastSweep < 1000) return;
    this.lastSweep = performance.now();
    const workers = this.db.prepare('SELECT id, pid FROM workers').all();
    const samChildren = this.orphanedSamChildren();
    if (workers.some(row => !processExists(Number(row.pid))) || samChildren.some(row => !processExists(Number(row.external_pid)))) {
      this.transaction(() => this.sweepDeadWorkers());
    }
  }

  private sweepDeadWorkers(): void {
    for (const worker of this.db.prepare('SELECT id, pid FROM workers').all()) {
      if (processExists(Number(worker.pid))) continue;
      this.db.prepare("DELETE FROM tickets WHERE owner = ? AND (state = 'queued' OR kind = 'raster')").run(worker.id!);
      this.db.prepare('DELETE FROM workers WHERE id = ?').run(worker.id!);
    }
    for (const row of this.orphanedSamChildren()) {
      if (!processExists(Number(row.external_pid))) this.db.prepare('DELETE FROM tickets WHERE id = ?').run(row.id!);
    }
  }

  private orphanedSamChildren() {
    return this.db.prepare(`
      SELECT tickets.id, external_pid FROM tickets LEFT JOIN workers ON workers.id = tickets.owner
      WHERE kind = 'sam' AND external_pid IS NOT NULL AND (state = 'uncertain' OR workers.id IS NULL)
    `).all();
  }

  /** The worker serializes its SAM child. Record its PID before waiting on it so an exited child can be reclaimed. */
  noteSamChild(pid: number): void {
    this.db.prepare("UPDATE tickets SET external_pid = ? WHERE owner = ? AND kind = 'sam' AND state = 'active'").run(pid, this.owner);
  }

  /** Called only once Docker has verified that this worker's listening-port namespace contains no old jobs. */
  reconcileDocker(): void {
    this.transaction(() => {
      this.sweepDeadWorkers();
      this.db.prepare("DELETE FROM tickets WHERE namespace = ? AND kind = 'docker' AND owner NOT IN (SELECT id FROM workers)").run(this.namespace);
    });
  }

  /** Called only once this worker's own runner has proved its own containers gone; it says nothing about any other worker's. */
  reclaimRecoveredDocker(): void {
    this.transaction(() => {
      this.db.prepare("DELETE FROM tickets WHERE owner = ? AND kind = 'docker' AND state = 'uncertain'").run(this.owner);
    });
  }

  close(): void {
    this.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM tickets WHERE owner = ? AND state != 'uncertain' LIMIT 1").get(this.owner)) {
        throw new Error('The host compute pool still has work for this worker.');
      }
      this.db.prepare('DELETE FROM workers WHERE id = ?').run(this.owner);
    });
    this.db.close();
  }
}

/** Managed workers have private TMPDIRs. A stable per-user path keeps their host limit shared. */
export function openHostWorkerComputePool(namespace: string, slots?: number): WorkerComputePool {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error('The host compute pool requires a local Unix user.');
  const directory = join('/tmp', `gimpshop-image-compute-${uid}`);
  try { mkdirSync(directory, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const stat = lstatSync(directory);
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o077) !== 0) throw new Error('The host compute pool directory must be private.');
  return new WorkerComputePool({ slots, namespace, database: join(directory, 'queue-v2.sqlite') });
}

const workerCompute = new AsyncLocalStorage<WorkerComputePool>();
let directPool: WorkerComputePool | undefined;
export function localWorkerComputePool(): WorkerComputePool {
  return directPool ??= new WorkerComputePool();
}

export function withWorkerComputePool<T>(pool: WorkerComputePool, operation: () => T): T {
  return workerCompute.run(pool, operation);
}

export function runWorkerDockerBranch<T>(pool: WorkerComputePool, signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
  // Branch-local raster helpers already have a slot. Reacquiring would deadlock a single-slot worker.
  return pool.run('docker', signal, () => workerCompute.exit(operation));
}

/** Provider adapters use this only around local work, outside network and CLI dispatch. */
export function runWorkerRaster<T>(signal: AbortSignal, operation: () => T | Promise<T>): Promise<T> {
  const pool = workerCompute.getStore();
  if (pool) return pool.run('raster', signal, operation);
  signal.throwIfAborted();
  return Promise.resolve(operation());
}
