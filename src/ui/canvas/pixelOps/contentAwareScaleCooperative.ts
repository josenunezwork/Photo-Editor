import { planCarveWorking, resampleBilinearSteps, seamCarveSteps, type CarveImage } from '@/lib/seamCarving';

/**
 * A clock deadline normally keeps each pump below one short browser task. This
 * cap retains that guarantee when `performance.now()` is coarse or frozen.
 */
// The ordinary 8 ms deadline is the browser scheduling mechanism. This is
// deliberately high enough that a normal clock reaches that deadline first;
// it only bounds privacy-coarsened or frozen clocks.
export const MAX_CONTENT_AWARE_SCALE_STEPS_PER_PUMP = 1024;

export function* contentAwareScaleWorkSteps(source: CarveImage, targetWidth: number, targetHeight: number): Generator<void, CarveImage, void> {
  const plan = planCarveWorking(source.width, source.height, targetWidth, targetHeight);
  const working = plan.scale < 1
    ? yield* resampleBilinearSteps(source, Math.round(source.width * plan.scale), Math.round(source.height * plan.scale))
    : source;
  const carved = yield* seamCarveSteps(working, plan.width, plan.height);
  return carved.width === targetWidth && carved.height === targetHeight
    ? carved : yield* resampleBilinearSteps(carved, targetWidth, targetHeight);
}

export async function drainCooperatively<T>(steps: Generator<void, T, void>, signal: AbortSignal, isCurrent: () => boolean): Promise<T | null> {
  for (;;) {
    if (signal.aborted || !isCurrent()) { steps.return(undefined as unknown as T); return null; }
    const deadline = performance.now() + 8;
    let stepsThisPump = 0;
    do {
      stepsThisPump += 1;
      const next = steps.next();
      if (next.done) {
        if (isCurrent()) return next.value;
        steps.return(undefined as unknown as T);
        return null;
      }
      if (signal.aborted) { steps.return(undefined as unknown as T); return null; }
    } while (stepsThisPump < MAX_CONTENT_AWARE_SCALE_STEPS_PER_PUMP && performance.now() < deadline);
    if (!isCurrent()) { steps.return(undefined as unknown as T); return null; }
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
  }
}
