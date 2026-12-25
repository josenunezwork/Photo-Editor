import { useEffect, useState } from 'react';

import type { FrameSize } from '@/lib/document/canvasFrame';
import type { ScopeSourceData } from '@/state/layerResourceBridge';

/** Longest side of a carved copy: a photo made much wider would otherwise be carved far past what the picture shows. */
const CARVED_EDGE = 480;

/**
 * `sample`, a small copy of `photo`, as Content-Aware Scale would leave it at `target`. Until that copy is ready the
 * last one stays; at the photo's own size, or with no target, it is `sample` itself.
 */
export function useCarvedSample(sample: ScopeSourceData | null, photo: FrameSize, target: FrameSize | null): ScopeSourceData | null {
  const [carved, setCarved] = useState<ScopeSourceData | null>(null);
  const { height, width } = target ?? photo;
  const same = width === photo.width && height === photo.height;
  useEffect(() => {
    if (!sample || same) { setCarved(null); return; }
    const controller = new AbortController();
    void (async () => {
      const [{ drainCooperatively }, { planCarveWorking, resampleBilinearSteps, seamCarveSteps }] = await Promise.all([
        import('@/ui/canvas/pixelOps/contentAwareScaleCooperative'), import('@/lib/seamCarving')]);
      const inSample = sample.width / photo.width;
      const plan = planCarveWorking(sample.width, sample.height, width * inSample, height * inSample, CARVED_EDGE);
      const source = { width: sample.width, height: sample.height, data: new Uint8ClampedArray(sample.data) };
      const steps = function* () {
        const working = plan.scale < 1 ? yield* resampleBilinearSteps(source,
          Math.max(1, Math.round(source.width * plan.scale)), Math.max(1, Math.round(source.height * plan.scale))) : source;
        return yield* seamCarveSteps(working, plan.width, plan.height);
      };
      const image = await drainCooperatively(steps(), controller.signal, () => true);
      if (image && !controller.signal.aborted) setCarved({ width: image.width, height: image.height, data: new Uint8Array(image.data) });
    })().catch(() => undefined);
    return () => controller.abort();
  }, [height, photo.height, photo.width, same, sample, width]);
  return same ? sample : carved ?? sample;
}
