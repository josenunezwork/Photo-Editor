import type { CreativePartnerSeriesRuntimeV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import type { SeriesReviewController } from './seriesReviewController';

// The weak key is the app-owned runtime. Closing the series body neither ends its work nor
// loses its exact review choices; releasing the runtime releases the binding too.
// This registry stays with Ask so Activity can read a live review without loading the review screens.
const retainedControllers = new WeakMap<CreativePartnerSeriesRuntimeV1, SeriesReviewController>();

/** Reading Activity cannot establish a controller or load its project. */
export function peekSeriesReviewController(runtime: CreativePartnerSeriesRuntimeV1): SeriesReviewController | null {
  return retainedControllers.get(runtime) ?? null;
}

export function retainSeriesReviewController(runtime: CreativePartnerSeriesRuntimeV1, controller: SeriesReviewController): void {
  retainedControllers.set(runtime, controller);
}

export function releaseSeriesReviewController(runtime: CreativePartnerSeriesRuntimeV1): void {
  retainedControllers.delete(runtime);
}
