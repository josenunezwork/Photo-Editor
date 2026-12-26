import type { CanvasActionOutcome, CanvasMutationOptions } from '@/lib/automation/agent/canvasPort';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';

import {
  WHOLE_LAYER_FILTER_CATALOG,
  type WholeLayerFilterCatalogEntry,
  type WholeLayerFilterMethod,
} from './wholeLayerFilterCatalog';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import type { WholeLayerFilterSelectionScope } from './wholeLayerFilterSelection';

type RunWholeLayerPixelOp = (
  entry: WholeLayerFilterCatalogEntry,
  method: WholeLayerFilterMethod,
  params: EditorCommandParameters,
  selectionScope: WholeLayerFilterSelectionScope,
  options?: CanvasMutationOptions,
) => Promise<CanvasActionOutcome>;

export type WholeLayerFilterAction = {
  /**
   * `options` STAYS FIRST. This type is structurally assigned to `AgentCanvasGatewayCommands`, whose
   * members are `(options?) => …`, so omitting `params` is what keeps the agent bridge, recipes,
   * project batches, and every existing caller compiling AND running on the whole layer with
   * `savedDefaults ?? defaults`.
   *
   * That is also the authority boundary, not just an ergonomic one: an agent calling this action
   * cannot reach the parameters at all, because it only ever supplies `options`. Per IMP32's
   * correction 3, per-pixel parameter authority is a human/`EDITOR_COMMAND_PARAMETERS_V1` capability
   * and granting it to a provider path would need an ADR. Do not reorder these arguments.
   */
  (options?: CanvasMutationOptions): Promise<CanvasActionOutcome>;
  /**
   * Parameterized callers must pass `selectionScope` explicitly so a new caller cannot forget:
   * `'selection'` for the filter window Apply button, `'whole'` for headless commands that name no
   * selection of their own.
   */
  (
    options: CanvasMutationOptions | undefined,
    params: EditorCommandParameters,
    selectionScope: WholeLayerFilterSelectionScope,
  ): Promise<CanvasActionOutcome>;
};

export type WholeLayerFilterActions = {
  readonly [Method in WholeLayerFilterMethod]: WholeLayerFilterAction;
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
      async (
        options?: CanvasMutationOptions,
        params?: EditorCommandParameters,
        selectionScope?: WholeLayerFilterSelectionScope,
      ) => {
        const table = WHOLE_LAYER_FILTER_PARAMS[method];
        // Saved commands keep their original kernel, except Dehaze's new negative range (adding haze),
        // which the older Dark Channel Prior kernel could not represent and previously rejected.
        const keepsSaved = table?.savedWhenNamed
          && !(method === 'dehazeImage' && typeof params?.omega === 'number' && params.omega < 0);
        const named = params && selectionScope === 'whole' && keepsSaved
          ? { ...params, savedKernel: table.savedDefaults!.savedKernel }
          : params;
        const baseParams = named ?? table?.savedDefaults ?? table?.defaults ?? {};
        // Only a parameterized caller that explicitly passes `'selection'` (the filter window)
        // clips; parameterless automation calls, saved recipes (`savedKernel`), and `'whole'`
        // callers always run on the whole layer.
        const effectiveScope: WholeLayerFilterSelectionScope =
          params !== undefined && selectionScope === 'selection' && baseParams.savedKernel === undefined
            ? 'selection'
            : 'whole';
        return run(
          WHOLE_LAYER_FILTER_CATALOG[method],
          method,
          baseParams,
          effectiveScope,
          options,
        );
      },
    ]),
  ) as WholeLayerFilterActions;
}
