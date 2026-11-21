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

interface RasterEntry {
  readonly aborter: AbortController;
  readonly ready: Promise<RasterResult | undefined>;
  bytes: number;
}

/** Holds verified, detached results for one Review. Only Keep can request publication. */
export class ProjectMethodReviewRasters {
  private readonly entries = new Map<number, RasterEntry>();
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
    this.pending = ordinals.filter(ordinal => !this.entries.has(ordinal));
    this.schedule();
  }

  async take(plan: AutomationJobPlan, draft: Pick<ProjectMethodCandidateRecord, 'jobId' | 'ordinal' | 'payloadDigest'>): Promise<ProjectMethodMaterialization | undefined> {
    if (!this.matches(plan, draft.jobId)) return undefined;
    const entry = this.entries.get(draft.ordinal);
    const prepared = await entry?.ready;
    return this.entries.get(draft.ordinal) === entry && prepared?.draftDigest === draft.payloadDigest ? prepared.result : undefined;
  }

  release(ordinal: number): void {
    const pending = this.pending.indexOf(ordinal);
    if (pending !== -1) this.pending.splice(pending, 1);
    this.drop(ordinal);
    this.schedule();
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelDispatch?.();
    this.pending.length = 0;
    this.pool.dispose();
    for (const ordinal of this.entries.keys()) this.drop(ordinal);
  }

  private drop(ordinal: number): void {
    const entry = this.entries.get(ordinal);
    if (!entry) return;
    this.entries.delete(ordinal);
    this.bytes -= entry.bytes;
    entry.aborter.abort();
  }

  private size(ordinal: number): number {
    // Allow for the full source, native foreground and alpha, mask, shadow, preview and logo.
    return 14 * (this.sourcePixels[ordinal] ?? 0) + 8 * this.outputPixels;
  }

  private canDispatch(): boolean {
    const next = this.pending[0];
    return !this.closed && next !== undefined && this.running < this.workerLimit
      && (!this.bytes || this.bytes + this.size(next) <= this.byteLimit);
  }

  private schedule(): void {
    if (this.cancelDispatch || !this.canDispatch()) return;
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
      const aborter = new AbortController();
      const bytes = this.size(ordinal);
      this.running++;
      this.bytes += bytes;
      const ready = this.prepare(ordinal, aborter.signal).catch(() => undefined).then(prepared => {
        this.running--;
        const entry = this.entries.get(ordinal);
        if (entry?.aborter === aborter) {
          entry.bytes = prepared?.result.kind === 'full' ? methodCandidateByteLength(prepared.result.record) : 0;
          this.bytes += entry.bytes - bytes;
        }
        this.schedule();
        return prepared;
      });
      this.entries.set(ordinal, { aborter, bytes, ready });
    }
  }

  private async prepare(ordinal: number, signal: AbortSignal): Promise<RasterResult | undefined> {
    const draft = await measureProjectMethodTiming('review.raster-read', () => this.database.readMethodCandidate(this.jobId, ordinal));
    signal.throwIfAborted();
    if (!draft?.candidate.deferredRaster) return undefined;
    const result = await measureProjectMethodTiming('review.raster-prepare', () => this.pool.materialize(this.plan, draft, signal));
    if (result.kind === 'unavailable' || (result.kind === 'needs-check' && result.receipt.failures.includes('execution-time-limit'))) return undefined;
    // Check the transferred bytes before making the result available to Keep.
    if (result.kind === 'full' && !await validateMethodCandidate(this.plan, result.record)) return undefined;
    signal.throwIfAborted();
    markProjectMethodTiming('review.raster-ready');
    return { draftDigest: draft.payloadDigest, result };
  }
}
