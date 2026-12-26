/**
 * Off-main area-mask work for Ask's canvas: feathers a selection's display-size wash and measures its outline, so
 * releasing a marquee, lasso or wand never spends the release frame on it, and makes the object finder's answers into
 * marks the size of the photo (objectMark.ts). Client: `areaMaskWorkerClient.ts`.
 */
import { areaMaskSelectionGeometry, type AreaMaskSelectionGeometryJob } from './areaMaskFeather';
import { closerMark, objectMark, type CloserMarkJob, type ObjectMarkJob } from './objectMark';
import { refineTappedThingCrop, type TappedThingEdgeCrop } from './tappedThingEdge';

export type AreaMaskWorkerJob =
  | Readonly<{ kind: 'selection'; job: AreaMaskSelectionGeometryJob }>
  | Readonly<{ kind: 'mark'; job: ObjectMarkJob }>
  | Readonly<{ kind: 'closer'; job: CloserMarkJob }>
  | Readonly<{ kind: 'edge'; job: TappedThingEdgeCrop }>;

/** The worker scope's `postMessage(message, transfer)`, typed through `Worker` because the project compiles with DOM types. */
const scope = self as unknown as Worker;

self.onmessage = (event: MessageEvent<Readonly<{ id: number; work: AreaMaskWorkerJob }>>) => {
  const { id, work } = event.data;
  try {
    if (work.kind === 'selection') {
      const result = areaMaskSelectionGeometry(work.job);
      scope.postMessage({ id, done: true, result }, [result.feathered.buffer, result.weights.buffer, result.dist.buffer]);
      return;
    }
    if (work.kind === 'edge') {
      const result = refineTappedThingCrop(work.job);
      scope.postMessage({ id, done: true, result }, [result.buffer]);
      return;
    }
    const result = work.kind === 'mark' ? objectMark(work.job) : closerMark(work.job);
    scope.postMessage({ id, done: true, result }, result ? [result.buffer] : []);
  } catch {
    scope.postMessage({ id, done: false });
  }
};
