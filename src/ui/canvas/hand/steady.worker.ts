/**
 * Off-main-thread compute worker for Steady Lasso snapping.
 * Imports only pure pixel math (no React, store, or WebGL) so its closure stays tiny and 24 MP work
 * never blocks the window. Client: `steadyWorkerClient.ts`.
 */
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { snapClosedLasso, type SnapClosedLassoOptions, type SteadyLassoResult } from './steadyLassoMath';

export interface SteadyWorkerJob {
  readonly photo: HandPhoto;
  readonly rough: readonly HandPoint[];
  readonly options: SnapClosedLassoOptions;
}

export type SteadyWorkerReply =
  | Readonly<{ id: number; done: true; result: SteadyLassoResult | null }>
  | Readonly<{ id: number; done: false }>;

const scope = self as unknown as Worker;

self.onmessage = (event: MessageEvent<Readonly<{ id: number; work: SteadyWorkerJob }>>) => {
  const { id, work } = event.data;
  try {
    const result = snapClosedLasso(work.photo, work.rough, work.options);
    const transfer: Transferable[] = result ? [result.weights.buffer as ArrayBuffer] : [];
    scope.postMessage({ id, done: true, result } satisfies SteadyWorkerReply, transfer);
  } catch {
    scope.postMessage({ id, done: false } satisfies SteadyWorkerReply);
  }
};
