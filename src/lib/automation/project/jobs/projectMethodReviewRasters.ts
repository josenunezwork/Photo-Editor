import { browserProjectBatchPoolLimits, ProjectMethodBatchPool } from './projectMethodBatchPool';
import { methodCandidateByteLength, validateMethodCandidate, type ProjectMethodMaterialization } from './projectMethodCandidate';
import type { AutomationJobsDatabase } from './database';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';
import { projectMethodSource, type ProjectMethodCandidateRecord } from './projectMethodTypes';
import type { AutomationJobPlan } from './types';

interface RasterResult {
  readonly draftDigest: string;
  readonly result: Exclude<ProjectMethodMaterialization, { kind: 'unavailable' }>;
}

export interface ProjectMethodInspection {
  readonly jobId: string;
  readonly ordinal: number;
  readonly payloadDigest: string;
  readonly result: Exclude<ProjectMethodMaterialization, { kind: 'unavailable' }>;
}

interface RasterEntry {
  readonly aborter: AbortController;
  readonly ready: Promise<RasterResult | undefined>;
  bytes: number;
  /** Preparation finished; only finished entries can be evicted. */
  done: boolean;
  /** Last-use tick for least-recently-used eviction. */
  used: number;
}

type DraftIdentity = Pick<ProjectMethodCandidateRecord, 'jobId' | 'ordinal' | 'payloadDigest'>;

/** Holds verified, detached results for one Review. Only Keep can request publication. */
export class ProjectMethodReviewRasters {
  private readonly listeners = new Set<() => void>();
  private readonly waiters = new Map<number, { ready: Promise<RasterEntry | undefined>; resolve: (entry: RasterEntry | undefined) => void }>();
  private revision = 0;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  readonly snapshot = (): number => this.revision;

  private changed(): void {
    this.revision++;
    for (const listener of this.listeners) listener();
  }

  private settle(ordinal: number, entry?: RasterEntry): void {
    this.waiters.get(ordinal)?.resolve(entry);
    this.waiters.delete(ordinal);
    this.drafts.delete(ordinal);
  }

  private readonly entries = new Map<number, RasterEntry>();
  /** Drafts an inspector already read, handed to the preparation it queued. */
  private readonly drafts = new Map<number, ProjectMethodCandidateRecord>();
  private readonly keepSelected = new Set<number>();
  private readonly prefetched = new Set<number>();
  private inspected: number | undefined;
  private tick = 0;
  private readonly planKey: string;
  private readonly pool: ProjectMethodBatchPool;
  private readonly byteLimit: number;
  private readonly sourcePixels: readonly number[];
  private pending: number[] = [];
  private bytes = 0;
  private running = 0;
  private workerLimit = 1;
  private background = true;
  private closed = false;
  private cancelDispatch: (() => void) | undefined;

  constructor(private readonly plan: AutomationJobPlan, private readonly jobId: string,
    private readonly database: Pick<AutomationJobsDatabase, 'readMethodCandidate'>,
    private readonly outputPixels: number) {
    this.planKey = JSON.stringify(plan);
    this.sourcePixels = plan.projectMethod?.targets.map(target => {
      const { width, height } = projectMethodSource(target);
      return width * height;
    }) ?? [];
    const maxPixels = Math.max(outputPixels, ...this.sourcePixels);
    const limits = browserProjectBatchPoolLimits(maxPixels, this.sourcePixels.length);
    this.pool = new ProjectMethodBatchPool(limits.keepWorkers);
    this.byteLimit = limits.maxInFlightCandidateBytes;
  }

  matches(plan: AutomationJobPlan, jobId: string): boolean {
    return !this.closed && this.jobId === jobId && this.planKey === JSON.stringify(plan);
  }

  updateReview(ordinals: readonly number[], terminal: boolean): void {
    // Apply still has its own pool while cards arrive. Leave it the CPU it needs to finish.
    this.workerLimit = terminal ? this.pool.width : 1;
    this.select(ordinals);
  }

  beginKeep(ordinals: readonly number[]): void {
    this.background = false;
    this.keepSelected.clear();
    for (const ordinal of ordinals) this.keepSelected.add(ordinal);
    this.prefetched.clear();
    this.workerLimit = this.pool.width;
    this.cancelDispatch?.();
    this.cancelDispatch = undefined;
    this.select(ordinals);
  }

  private select(ordinals: readonly number[]): void {
    const selected = new Set(ordinals);
    for (const ordinal of this.entries.keys()) {
      if (!selected.has(ordinal)) this.drop(ordinal);
    }
    for (const ordinal of this.waiters.keys()) if (!selected.has(ordinal)) this.settle(ordinal);
    this.pending = ordinals.filter(ordinal => !this.entries.has(ordinal));
    this.schedule();
  }

  private async checked(entry: RasterEntry | undefined, draft: DraftIdentity): Promise<RasterResult | undefined> {
    const prepared = await entry?.ready;
    return !this.closed && draft.jobId === this.jobId && this.entries.get(draft.ordinal) === entry
      && prepared?.draftDigest === draft.payloadDigest ? prepared : undefined;
  }

  async take(plan: AutomationJobPlan, draft: DraftIdentity): Promise<ProjectMethodMaterialization | undefined> {
    if (!this.matches(plan, draft.jobId)) return undefined;
    const prepared = await this.checked(this.entries.get(draft.ordinal), draft);
    // Keep retries a timed-out preparation; inspection may still explain why it failed.
    return prepared?.result.kind === 'needs-check' && prepared.result.receipt.failures.includes('execution-time-limit')
      ? undefined : prepared?.result;
  }

  async inspect(ordinal: number): Promise<ProjectMethodInspection | undefined> {
    if (this.closed || !this.valid(ordinal)) return undefined;
    this.inspected = ordinal;
    this.prefetched.clear();
    const known = this.entries.get(ordinal);
    // A result finished before this read needs no second read: the digest comparison proves it current.
    const finished = known?.done ? known : undefined;
    const draft = await this.database.readMethodCandidate(this.jobId, ordinal);
    if (!draft || this.closed) return undefined;
    let entry = this.entries.get(ordinal);
    // A preparation queued here uses this very draft, so its digest check is the freshness check.
    let current = entry !== undefined && entry === finished;
    if (!entry) {
      current = true;
      this.drafts.set(ordinal, draft);
      let waiting = this.waiters.get(ordinal);
      if (!waiting) {
        let dispatch = null as ((entry: RasterEntry | undefined) => void) | null;
        const ready = new Promise<RasterEntry | undefined>(resolve => { dispatch = resolve; });
        waiting = { ready, resolve: dispatch! };
        this.waiters.set(ordinal, waiting);
      }
      this.pending = [ordinal, ...this.pending.filter(value => value !== ordinal)];
      this.schedule();
      entry = await waiting.ready;
    }
    const prepared = await this.checked(entry, draft);
    if (!prepared || !entry) return undefined;
    if (!current) {
      // The running preparation read its own draft; the record may have been replaced meanwhile.
      const latest = await this.database.readMethodCandidate(this.jobId, ordinal);
      if (this.closed || this.entries.get(ordinal) !== entry || latest?.payloadDigest !== draft.payloadDigest) return undefined;
    }
    entry.used = ++this.tick;
    return { jobId: this.jobId, ordinal, payloadDigest: draft.payloadDigest, result: prepared.result };
  }

  /** Warms up to two neighbours at background priority. They are protected until the next prefetch or inspect. */
  prefetch(ordinals: readonly number[]): void {
    if (this.closed || !this.background) return;
    this.prefetched.clear();
    for (const ordinal of ordinals) {
      if (this.prefetched.size === 2) break;
      if (this.valid(ordinal)) this.prefetched.add(ordinal);
    }
    const queued = [...this.prefetched].filter(ordinal => {
      const entry = this.entries.get(ordinal);
      if (entry) entry.used = ++this.tick;
      return !entry;
    });
    if (!queued.length) return;
    // A waiting inspector stays first in line.
    const head = this.inspected !== undefined && this.waiters.has(this.inspected) && this.pending[0] === this.inspected ? [this.inspected] : [];
    this.pending = [...head, ...queued, ...this.pending.filter(ordinal => !queued.includes(ordinal) && !head.includes(ordinal))];
    this.schedule();
  }

  /** Test hook: reserved bytes equal what the live entries hold. */
  assertLedger(): void {
    let sum = 0;
    for (const entry of this.entries.values()) sum += entry.bytes;
    if (sum !== this.bytes) throw new Error(`Review raster ledger ${this.bytes} does not match entries ${sum}`);
  }

  private valid(ordinal: number): boolean {
    return Number.isInteger(ordinal) && ordinal >= 0 && ordinal < this.sourcePixels.length;
  }

  release(ordinal: number): void {
    const pending = this.pending.indexOf(ordinal);
    if (pending !== -1) this.pending.splice(pending, 1);
    this.settle(ordinal);
    this.drop(ordinal);
    this.schedule();
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelDispatch?.();
    this.pending.length = 0;
    this.prefetched.clear();
    for (const ordinal of this.waiters.keys()) this.settle(ordinal);
    this.changed();
    this.pool.dispose();
    for (const ordinal of this.entries.keys()) this.drop(ordinal);
  }

  private drop(ordinal: number): void {
    const entry = this.entries.get(ordinal);
    if (!entry) return;
    this.entries.delete(ordinal);
    this.bytes -= entry.bytes;
    entry.aborter.abort();
    this.changed();
  }

  private size(ordinal: number): number {
    // Allow for the full source, native foreground and alpha, mask, shadow, preview and logo.
    return 14 * (this.sourcePixels[ordinal] ?? 0) + 8 * this.outputPixels;
  }

  private fits(bytes: number, ordinal: number): boolean {
    return !bytes || bytes + this.size(ordinal) <= this.byteLimit;
  }

  private canDispatch(): boolean {
    const next = this.pending[0];
    return !this.closed && next !== undefined && this.running < this.workerLimit
      && (this.fits(this.bytes, next) || this.evictFor(next));
  }

  /** Frees least-recently-used finished entries for an inspected or prefetched photo, only when that makes it fit. */
  private evictFor(ordinal: number): boolean {
    if (ordinal !== this.inspected && !this.prefetched.has(ordinal)) return false;
    // Keep reads prepared rasters from here: never evict while a Keep preparation is running.
    for (const kept of this.keepSelected) if (this.entries.get(kept)?.done === false) return false;
    const victims = [...this.entries].filter(([held, entry]) => entry.done && entry.bytes > 0 && held !== ordinal
      && held !== this.inspected && !this.prefetched.has(held) && !this.keepSelected.has(held))
      .sort((a, b) => a[1].used - b[1].used);
    let remaining = this.bytes, count = 0;
    while (!this.fits(remaining, ordinal) && count < victims.length) remaining -= victims[count++]![1].bytes;
    if (!this.fits(remaining, ordinal)) return false;
    for (const [held] of victims.slice(0, count)) this.drop(held);
    return true;
  }

  private schedule(): void {
    if (!this.canDispatch()) {
      // Completed entries cannot free budget themselves; do not leave an inspector waiting forever.
      if (!this.running) for (const ordinal of this.waiters.keys()) this.settle(ordinal);
      return;
    }
    if (this.cancelDispatch) return;
    if (!this.background) {
      this.fill();
      return;
    }
    const dispatch = () => { this.cancelDispatch = undefined; this.fill(); };
    if (typeof requestIdleCallback === 'function' && typeof cancelIdleCallback === 'function') {
      const id = requestIdleCallback(dispatch, { timeout: 200 });
      this.cancelDispatch = () => cancelIdleCallback(id);
    } else {
      const id = setTimeout(dispatch, 0);
      this.cancelDispatch = () => clearTimeout(id);
    }
  }

  private fill(): void {
    while (this.canDispatch()) {
      const ordinal = this.pending.shift()!;
      const draft = this.drafts.get(ordinal);
      this.drafts.delete(ordinal);
      const aborter = new AbortController();
      const bytes = this.size(ordinal);
      this.running++;
      this.bytes += bytes;
      const ready = this.prepare(ordinal, aborter.signal, draft).catch(() => undefined).then(prepared => {
        this.running--;
        const entry = this.entries.get(ordinal);
        if (entry?.aborter === aborter) {
          entry.bytes = prepared?.result.kind === 'full' ? methodCandidateByteLength(prepared.result.record) : 0;
          this.bytes += entry.bytes - bytes;
          entry.done = true;
          entry.used = ++this.tick;
        }
        this.schedule();
        return prepared;
      });
      const entry: RasterEntry = { aborter, bytes, ready, done: false, used: ++this.tick };
      this.entries.set(ordinal, entry);
      this.settle(ordinal, entry);
    }
  }

  private async prepare(ordinal: number, signal: AbortSignal, given?: ProjectMethodCandidateRecord): Promise<RasterResult | undefined> {
    const draft = given ?? await measureProjectMethodTiming('review.raster-read', () => this.database.readMethodCandidate(this.jobId, ordinal));
    signal.throwIfAborted();
    if (!draft) return undefined;
    if (!draft.candidate.deferredRaster) {
      if (!draft.nativePixels || !await validateMethodCandidate(this.plan, draft)) return undefined;
      signal.throwIfAborted();
      return { draftDigest: draft.payloadDigest, result: { kind: 'full', record: { ...draft, nativePixels: draft.nativePixels } } };
    }
    const result = await measureProjectMethodTiming('review.raster-prepare', () => this.pool.materialize(this.plan, draft, signal));
    if (result.kind === 'unavailable') return undefined;
    // Check the transferred bytes before making the result available to Keep.
    if (result.kind === 'full' && !await validateMethodCandidate(this.plan, result.record)) return undefined;
    signal.throwIfAborted();
    markProjectMethodTiming('review.raster-ready');
    return { draftDigest: draft.payloadDigest, result };
  }
}
