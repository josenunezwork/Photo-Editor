/** Off-main-thread compute worker for Steady Lasso snapping and edge-keep refinement (`steadyWorkerClient.ts`). */
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { computeEdgeKeepMask } from './steadyEdgeKeep';
import { snapClosedLasso, type SnapClosedLassoOptions, type SteadyLassoResult } from './steadyLassoMath';

export type SteadyWorkerJob =
  | Readonly<{ kind: 'lasso'; photo: HandPhoto; rough: readonly HandPoint[]; options: SnapClosedLassoOptions }>
  | Readonly<{ kind: 'edgeKeep'; photo: HandPhoto; seed: HandPoint; seedRadius: number }>;

export type SteadyWorkerReply =
  | Readonly<{ id: number; done: true; kind: 'lasso'; result: SteadyLassoResult | null }>
  | Readonly<{ id: number; done: true; kind: 'edgeKeep'; alpha: Float32Array }>
  | Readonly<{ id: number; done: false }>;

const scope = self as unknown as Worker;

self.onmessage = (event: MessageEvent<Readonly<{ id: number; work: SteadyWorkerJob }>>) => {
  const { id, work } = event.data;
  try {
    if (work.kind === 'edgeKeep') {
      const { alpha } = computeEdgeKeepMask(work.photo, work.seed, { seedRadius: work.seedRadius });
      scope.postMessage({ id, done: true, kind: 'edgeKeep', alpha } satisfies SteadyWorkerReply, [alpha.buffer as ArrayBuffer]);
      return;
    }
    const result = snapClosedLasso(work.photo, work.rough, work.options);
    scope.postMessage({ id, done: true, kind: 'lasso', result } satisfies SteadyWorkerReply, result ? [result.weights.buffer as ArrayBuffer] : []);
  } catch {
    scope.postMessage({ id, done: false } satisfies SteadyWorkerReply);
  }
};
