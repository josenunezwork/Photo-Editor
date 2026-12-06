// Per-slot post-encode qualification and source mark cleaning off the coordinator's main thread. Each
// parallel Prepare slot gets one child; the slot awaits its own child while the coordinator serves the
// other slots. A transport failure (child crash, timeout, spawn error) falls back to in-process work
// for that slot, so a result is always the same bytes as the inline path.
import { resolve } from 'node:path';
import type { ProductQualificationResult } from '@/lib/marketplace/qualification';
import { PersistentPhotoWorker } from './batchSupervisor';
import type { CleanSourceJob, CleanSourceOutcome } from './prepareMarkGuard';
import { qualifyOutput, unwrapQualifyOutcome, type QualifyOutputJob, type QualifyOutputOutcome } from './releaseQualifyWorkerJob';
import { message } from './storage';

export interface OutputQualifier {
  qualify(job: QualifyOutputJob): Promise<ProductQualificationResult | null>;
  /** Cleans a source in this slot's child; null when there is no child to do it (the caller cleans in-process). */
  clean?(job: CleanSourceJob): Promise<CleanSourceOutcome | null>;
  close(): Promise<void>;
}

/** What a slot child is asked to do; a null job is the warm-up. */
export type SlotWorkerJob = QualifyOutputJob | { readonly clean: CleanSourceJob };

export const inProcessQualifier: OutputQualifier = {
  qualify: async job => qualifyOutput(job),
  close: async () => undefined,
};

/** Generous: on expiry the child is killed and the photo is qualified in-process instead, never held. */
export const QUALIFY_WORKER_TIMEOUT_MS = 120_000;
const WORKER_SCRIPT = resolve(import.meta.dirname, 'releaseQualifyWorker.ts');

export function startQualifyWorker(onFallback: (reason: string) => void = () => {}, timeoutMs = QUALIFY_WORKER_TIMEOUT_MS): OutputQualifier & { warm(): Promise<void> } {
  const worker = new PersistentPhotoWorker<SlotWorkerJob | null, QualifyOutputOutcome | CleanSourceOutcome | null>('qualify', timeoutMs, WORKER_SCRIPT);
  let broken = false;
  // The child takes one request at a time; a slot's requests queue here.
  let queue: Promise<unknown> = Promise.resolve();
  const request = <T>(work: SlotWorkerJob | null): Promise<T | null> => {
    const next = queue.then(async () => {
      if (broken) return null;
      try { return await worker.request(work) as T | null; } catch (error) { await fallBack(error); return null; }
    });
    queue = next.catch(() => undefined);
    return next;
  };
  const fallBack = async (error: unknown) => {
    if (broken) return;
    broken = true;
    onFallback(message(error).split('\n', 1)[0]!);
    await worker.close();
  };
  return {
    async warm() { await request(null); },
    async qualify(job) {
      const outcome = await request<QualifyOutputOutcome>(job);
      return outcome ? unwrapQualifyOutcome(outcome) : qualifyOutput(job);
    },
    clean: job => request<CleanSourceOutcome>({ clean: job }),
    close: () => worker.close(),
  };
}
