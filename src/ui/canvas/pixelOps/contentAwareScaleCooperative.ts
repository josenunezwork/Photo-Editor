import { planCarveWorking, resampleBilinearSteps, seamCarveSteps, type CarveImage } from '@/lib/seamCarving';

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
    do {
      const next = steps.next();
      if (next.done) return next.value;
      if (signal.aborted || !isCurrent()) { steps.return(undefined as unknown as T); return null; }
    } while (performance.now() < deadline);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
  }
}
