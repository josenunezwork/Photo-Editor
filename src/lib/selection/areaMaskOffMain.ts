/**
 * Runs Ask's selection-wash feather and outline measure (`areaMaskSelectionGeometry`) off the release frame: in
 * `areaMask.worker.ts` with transferred buffers, or, where no worker can start (tests, a refused worker), in this
 * thread after the next frame has painted. Either way the bytes are the in-thread function's.
 */
import {
  areaMaskSelectionGeometry,
  type AreaMaskSelectionGeometry,
  type AreaMaskSelectionGeometryJob,
} from './areaMaskFeather';
import { areaMaskWorkerStarts, runInAreaMaskWorker } from './areaMaskWorkerClient';

/** Resolves once the current frame has painted: a frame callback, then a task after it. */
export function afterNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const task = () => setTimeout(resolve, 0);
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(task);
    else task();
  });
}

/**
 * Feathers and measures a selection's wash away from the release frame. `build` makes the job and may be called
 * twice: once for the worker (its `small` buffer is transferred) and once more if the worker fails.
 */
export async function areaMaskSelectionGeometryOffMain(
  build: () => AreaMaskSelectionGeometryJob,
): Promise<AreaMaskSelectionGeometry> {
  if (areaMaskWorkerStarts()) {
    const job = build();
    const answer = await runInAreaMaskWorker<AreaMaskSelectionGeometry>({ kind: 'selection', job }, [job.small.buffer]);
    if (answer) return answer.result;
  }
  await afterNextPaint();
  return areaMaskSelectionGeometry(build());
}

/**
 * Latest-only wrapper: each call supersedes the previous one, whose promise then resolves to null, so a selection
 * released before the previous one's answer never paints the stale outline.
 */
export function createLatestAreaMaskGeometry(): (build: () => AreaMaskSelectionGeometryJob) => Promise<AreaMaskSelectionGeometry | null> {
  let generation = 0;
  return async (build) => {
    const mine = ++generation;
    const result = await areaMaskSelectionGeometryOffMain(build);
    return mine === generation ? result : null;
  };
}
