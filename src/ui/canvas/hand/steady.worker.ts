/**
 * Off-main-thread compute worker for Steady Lasso snapping and full-size Edge-Keep boundary refinement.
 * Imports only pure pixel math (no React, store, or WebGL) so its closure stays tiny and 24 MP work
 * never blocks the window. Client: `steadyWorkerClient.ts`.
 */
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { refineEdgeKeepTile, type RefineEdgeKeepTileJob } from './steadyEdgeKeepMath';
import { snapClosedLasso, type SnapClosedLassoOptions, type SteadyLassoResult } from './steadyLassoMath';

export type SteadyWorkerJob =
  | Readonly<{
    kind: 'lasso';
    photo: HandPhoto;
    rough: readonly HandPoint[];
    options: SnapClosedLassoOptions;
  }>
  | Readonly<{
    kind: 'edge-keep-tile';
    job: RefineEdgeKeepTileJob;
  }>;

export type SteadyWorkerReply =
  | Readonly<{ id: number; done: true; kind: 'lasso'; result: SteadyLassoResult | null }>
  | Readonly<{ id: number; done: true; kind: 'edge-keep-tile'; result: Float32Array | null }>
  | Readonly<{ id: number; done: false }>;

const scope = self as unknown as Worker;

self.onmessage = (event: MessageEvent<Readonly<{ id: number; work: SteadyWorkerJob }>>) => {
  const { id, work } = event.data;
  try {
    if (work.kind === 'lasso') {
      const result = snapClosedLasso(work.photo, work.rough, work.options);
      const transfer: Transferable[] = result ? [result.weights.buffer as ArrayBuffer] : [];
      scope.postMessage({ id, done: true, kind: 'lasso', result } satisfies SteadyWorkerReply, transfer);
      return;
    }
    const result = refineEdgeKeepTile(work.job);
    const transfer: Transferable[] = result ? [result.buffer as ArrayBuffer] : [];
    scope.postMessage({ id, done: true, kind: 'edge-keep-tile', result } satisfies SteadyWorkerReply, transfer);
  } catch {
    scope.postMessage({ id, done: false } satisfies SteadyWorkerReply);
  }
};
