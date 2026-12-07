// Per-slot post-encode qualification off the coordinator's main thread. Each parallel Prepare slot
// gets one child; the slot awaits its own child while the coordinator serves the other slots.
// A transport failure (child crash, timeout, spawn error) falls back to in-process qualification
// for that slot, so a result is always the same bytes as the inline path.
import { resolve } from 'node:path';
import type { ProductQualificationResult } from '@/lib/marketplace/qualification';
import { PersistentPhotoWorker } from './batchSupervisor';
import { qualifyOutput, unwrapQualifyOutcome, type QualifyOutputJob, type QualifyOutputOutcome } from './releaseQualifyWorkerJob';
import { message } from './storage';

export interface OutputQualifier {
  qualify(job: QualifyOutputJob): Promise<ProductQualificationResult | null>;
  close(): Promise<void>;
}

export const inProcessQualifier: OutputQualifier = {
  qualify: async job => qualifyOutput(job),
  close: async () => undefined,
};

/** Generous: on expiry the child is killed and the photo is qualified in-process instead, never held. */
export const QUALIFY_WORKER_TIMEOUT_MS = 120_000;
const WORKER_SCRIPT = resolve(import.meta.dirname, 'releaseQualifyWorker.ts');

export function startQualifyWorker(onFallback: (reason: string) => void = () => {}, timeoutMs = QUALIFY_WORKER_TIMEOUT_MS): OutputQualifier & { warm(): Promise<void> } {
  const worker = new PersistentPhotoWorker<QualifyOutputJob | null, QualifyOutputOutcome | null>('qualify', timeoutMs, WORKER_SCRIPT);
  let broken = false;
  const fallBack = async (error: unknown) => {
    if (broken) return;
    broken = true;
    onFallback(message(error).split('\n', 1)[0]!);
    await worker.close();
  };
  return {
    async warm() {
      try { await worker.request(null); } catch (error) { await fallBack(error); }
    },
    async qualify(job) {
      if (!broken) {
        let outcome = null as QualifyOutputOutcome | null;
        try { outcome = await worker.request(job); } catch (error) { await fallBack(error); }
        if (outcome) return unwrapQualifyOutcome(outcome);
      }
      return qualifyOutput(job);
    },
    close: () => worker.close(),
  };
}
