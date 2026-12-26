/**
 * Lazy runtime entry for Steady tools (`steadyLasso`, `steadyShape`, `steadyEdgeKeep`), loaded on first use
 * via `steadyLoad.ts` so `src/lib/hand/` never enters start-up bundles.
 */
export { runSteadyLassoSnap, snapClosedLasso, STEADY_LASSO_REACH_SCREEN_PX } from './steadyLasso';
export { evaluateSteadyShape, fitSteadyShape, STEADY_HOLD_MS, STEADY_HOLD_SLOP_SCREEN_PX, type SteadyFittedShape, type SteadyRawPoint } from './steadyShape';
export { computeEdgeKeepMask, createSteadyEdgeKeepSession, refineEdgeKeepTile, type SteadyEdgeKeepSession } from './steadyEdgeKeep';
export { setStrokeCoverageMask } from '@/tools/paint/brush';
