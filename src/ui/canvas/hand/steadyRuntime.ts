/** Lazy runtime entry for Steady tools, loaded on first use via `steadyLoad.ts`. */
export { runSteadyLassoSnap, snapClosedLasso, STEADY_LASSO_REACH_SCREEN_PX } from './steadyLasso';
export { evaluateSteadyShape, fitSteadyShape, STEADY_HOLD_MS, STEADY_HOLD_SLOP_SCREEN_PX, type SteadyFittedShape, type SteadyRawPoint } from './steadyShape';
export { computeEdgeKeepMask, createSteadyEdgeKeepSession, type SteadyEdgeKeepSession } from './steadyEdgeKeep';
export { computeEdgeKeepMaskOffMain } from './steadyWorkerClient';
export { setStrokeCoverageMask } from '@/tools/paint/brush';
