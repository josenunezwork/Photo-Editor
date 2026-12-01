import { channel } from 'node:diagnostics_channel';
import { currentWorkerRequestId, recordWorkerStage, type ReceiptStage } from './requestReceipt';

const phases = channel('gimpshop:image-worker-phase');

export function logImageWorkerPhases(): void {
  phases.subscribe(timing => process.stdout.write(`image-worker-phase ${JSON.stringify(timing)}\n`));
}

export async function timeImageWorkerPhase<T>(phase: ReceiptStage, work: () => Promise<T>): Promise<T> {
  const requestId = currentWorkerRequestId();
  if (!phases.hasSubscribers && !requestId) return await work();
  const start = performance.now();
  try {
    return await work();
  } finally {
    const durationMs = performance.now() - start;
    recordWorkerStage(phase, durationMs);
    phases.publish({ phase, startedAt: performance.timeOrigin + start, durationMs, ...(requestId ? { requestId } : {}) });
  }
}
