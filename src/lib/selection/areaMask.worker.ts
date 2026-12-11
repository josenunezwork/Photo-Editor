/**
 * Off-main area-mask work for Ask's canvas: feathers a selection's display-size wash and measures its outline, so
 * releasing a marquee, lasso or wand never spends the release frame on it. Client: `areaMaskOffMain.ts`.
 */
import { areaMaskSelectionGeometry, type AreaMaskSelectionGeometryJob } from './areaMaskFeather';

/** The worker scope's `postMessage(message, transfer)`, typed through `Worker` because the project compiles with DOM types. */
const scope = self as unknown as Worker;

self.onmessage = (event: MessageEvent<{ id: number; job: AreaMaskSelectionGeometryJob }>) => {
  const { id, job } = event.data;
  try {
    const result = areaMaskSelectionGeometry(job);
    scope.postMessage({ id, result }, [result.feathered.buffer, result.weights.buffer, result.dist.buffer]);
  } catch {
    scope.postMessage({ id, result: null });
  }
};
