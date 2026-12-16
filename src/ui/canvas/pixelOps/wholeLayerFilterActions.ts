import type { CanvasActionOutcome, CanvasMutationOptions } from '@/lib/automation/agent/canvasPort';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';

import {
  WHOLE_LAYER_FILTER_CATALOG,
  type WholeLayerFilterCatalogEntry,
  type WholeLayerFilterMethod,
} from './wholeLayerFilterCatalog';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

type RunWholeLayerPixelOp = (
  entry: WholeLayerFilterCatalogEntry,
  method: WholeLayerFilterMethod,
  params: EditorCommandParameters,
  options?: CanvasMutationOptions,
) => Promise<CanvasActionOutcome>;

export type WholeLayerFilterActions = {
  /**
   * `options` STAYS FIRST. This type is structurally assigned to `AgentCanvasGatewayCommands`, whose
   * members are `(options?) => …`, so appending `params` in second position is what keeps the agent
   * bridge, recipes, and every existing caller compiling AND behaving identically — they pass no
   * params and get the descriptor defaults.
   *
   * That is also the authority boundary, not just an ergonomic one: an agent calling this action
   * cannot reach the parameters at all, because it only ever supplies `options`. Per IMP32's
   * correction 3, per-pixel parameter authority is a human/`EDITOR_COMMAND_PARAMETERS_V1` capability
   * and granting it to a provider path would need an ADR. Do not reorder these arguments.
   */
  readonly [Method in WholeLayerFilterMethod]: (
    options?: CanvasMutationOptions,
    params?: EditorCommandParameters,
  ) => Promise<CanvasActionOutcome>;
};

/**
 * Binds the declarative filter catalogue to the one canvas-owned transaction runner. Keeping this
 * table-shaped means adding a filter cannot grow another bespoke CanvasView callback and its
 * dependency-array entry.
 *
 * GR1 Lane H changed what is bound. There used to be a first-use `await import()` here that pulled
 * `wholeLayerFilterRegistry.ts` — the 22 CPU kernels — onto the main thread so `runWholeLayerPixelOp`
 * could call `spec.process` synchronously. The kernels now live in the Worker and the main thread
 * never loads them at all, so the action passes the *catalogue entry* (label and toast strings) and
 * the method name; the runner posts the method name across the boundary and the worker resolves it
 * against its own registry.
 *
 * The action bodies are consequently synchronous up to `run`, where they previously awaited a
 * dynamic import first. The worker's own module fetch happens inside `run`, after the mutation
 * authority has been asserted — strictly closer to the mutation than the old import was.
 */
export function createWholeLayerFilterActions(run: RunWholeLayerPixelOp): WholeLayerFilterActions {
  return Object.fromEntries(
    (Object.keys(WHOLE_LAYER_FILTER_CATALOG) as WholeLayerFilterMethod[]).map((method) => [
      method,
      async (options?: CanvasMutationOptions, params?: EditorCommandParameters) => run(
        WHOLE_LAYER_FILTER_CATALOG[method],
        method,
        params ?? WHOLE_LAYER_FILTER_PARAMS[method]?.savedDefaults ?? WHOLE_LAYER_FILTER_PARAMS[method]?.defaults ?? {},
        options,
      ),
    ]),
  ) as WholeLayerFilterActions;
}
