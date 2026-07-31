import type { CanvasActionOutcome, CanvasMutationOptions } from '@/lib/automation/agent/canvasPort';

import { WHOLE_LAYER_FILTERS, type WholeLayerFilterSpec } from './wholeLayerFilterRegistry';

type RunWholeLayerPixelOp = (
  process: WholeLayerFilterSpec['process'],
  label: string,
  successMessage: string,
  noLayerMessage: string,
  options?: CanvasMutationOptions,
) => Promise<CanvasActionOutcome>;

type WholeLayerFilterMethod = keyof typeof WHOLE_LAYER_FILTERS;

export type WholeLayerFilterActions = {
  readonly [Method in WholeLayerFilterMethod]: (options?: CanvasMutationOptions) => Promise<CanvasActionOutcome>;
};

/**
 * Binds the declarative filter catalogue to the one canvas-owned transaction
 * runner. Keeping this table-shaped means adding a filter cannot grow another
 * bespoke CanvasView callback and its dependency-array entry.
 */
export function createWholeLayerFilterActions(run: RunWholeLayerPixelOp): WholeLayerFilterActions {
  return Object.fromEntries(
    Object.entries(WHOLE_LAYER_FILTERS).map(([method, spec]) => [
      method,
      (options?: CanvasMutationOptions) => run(spec.process, spec.label, spec.successMsg, spec.noLayerMsg, options),
    ]),
  ) as WholeLayerFilterActions;
}
