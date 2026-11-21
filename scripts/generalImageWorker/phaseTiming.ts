import { channel } from 'node:diagnostics_channel';

const phases = channel('gimpshop:image-worker-phase');
type Phase = 'turn-body' | 'planner' | 'critic' | 'region-chain' | 'sam' | 'photo-warmup'
  | 'sandbox' | 'image-service' | 'gate-prepare' | 'gate-evaluate' | 'encode-response';

export function logImageWorkerPhases(): void {
  phases.subscribe(timing => process.stdout.write(`image-worker-phase ${JSON.stringify(timing)}\n`));
}

/** Local diagnostics carry elapsed time only. They stay dormant without an explicit subscriber. */
export function timeImageWorkerPhase<T>(phase: Phase, work: () => Promise<T>): Promise<T> {
  if (!phases.hasSubscribers) return work();
  const start = performance.now();
  return work().finally(() => {
    phases.publish({ phase, startedAt: performance.timeOrigin + start, durationMs: performance.now() - start });
  });
}
