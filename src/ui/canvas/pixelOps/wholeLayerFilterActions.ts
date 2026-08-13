import type { CanvasActionOutcome, CanvasMutationOptions } from '@/lib/automation/agent/canvasPort';
import { resampleBilinear, type CarveImage } from '@/lib/seamCarving';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';

import { WHOLE_LAYER_FILTERS, type WholeLayerFilterSpec } from './wholeLayerFilterRegistry';
import { WHOLE_LAYER_FILTER_PARAMS } from './wholeLayerFilterParams';

type RunWholeLayerPixelOp = (
  spec: WholeLayerFilterSpec,
  method: WholeLayerFilterMethod,
  params: EditorCommandParameters,
  options?: CanvasMutationOptions,
) => Promise<CanvasActionOutcome>;

type WholeLayerFilterMethod = keyof typeof WHOLE_LAYER_FILTERS;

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

/** Smallest working edge worth running a spatial filter at. */
const MIN_WORKING_EDGE = 16;

/**
 * Runs a declarative filter under its `workingEdge` bound and returns a result at
 * the input's exact dimensions.
 *
 * Below the cap (or with no cap declared) this is exactly `spec.process(image)` —
 * byte-identical to the unbounded path, so small and medium layers are untouched.
 * Above it the layer is bilinearly downsampled to the cap, filtered, and resampled
 * back, which converts an unbounded O(N·window) cost into a fixed one.
 *
 * Two invariants the runner depends on:
 *
 * - **Alpha survives byte-exact.** Every capped filter documents "alpha preserved",
 *   and a bilinear down/up round trip would erode a soft-edged layer, so the source
 *   alpha is copied back over the resampled result rather than resampled with it.
 * - **A misbehaving filter still fails closed.** If `process` returns dimensions
 *   other than the working ones it was handed, the result is returned untouched so
 *   the runner's own width/height/byteLength check rejects it, instead of being
 *   silently resampled into a plausible-looking buffer.
 *
 * Fully synchronous, like `process` itself: the runner's transaction contract
 * (readback → process → checked snapshots → history witness with no interleaved
 * event) does not admit an await here.
 */
export function applyWholeLayerFilter(
  spec: WholeLayerFilterSpec,
  image: CarveImage,
  params: EditorCommandParameters = {},
): CarveImage {
  const declared = spec.workingEdge;
  const longEdge = Math.max(image.width, image.height);
  if (declared === undefined) return spec.process(image, params);

  const cap = Math.max(MIN_WORKING_EDGE, Math.floor(declared));
  if (longEdge <= cap) return spec.process(image, params);

  const scale = cap / longEdge;
  const workWidth = Math.max(1, Math.round(image.width * scale));
  const workHeight = Math.max(1, Math.round(image.height * scale));
  const processed = spec.process(resampleBilinear(image, workWidth, workHeight), params);
  if (processed.width !== workWidth || processed.height !== workHeight) {
    return processed;
  }

  const restored = resampleBilinear(processed, image.width, image.height);
  for (let a = 3; a < restored.data.length; a += 4) {
    restored.data[a] = image.data[a];
  }
  return restored;
}

/**
 * Binds the declarative filter catalogue to the one canvas-owned transaction
 * runner. Keeping this table-shaped means adding a filter cannot grow another
 * bespoke CanvasView callback and its dependency-array entry.
 */
export function createWholeLayerFilterActions(run: RunWholeLayerPixelOp): WholeLayerFilterActions {
  return Object.fromEntries(
    Object.entries(WHOLE_LAYER_FILTERS).map(([method, spec]) => [
      method,
      (options?: CanvasMutationOptions, params?: EditorCommandParameters) => run(
        spec,
        method as WholeLayerFilterMethod,
        params ?? WHOLE_LAYER_FILTER_PARAMS[method]?.defaults ?? {},
        options,
      ),
    ]),
  ) as WholeLayerFilterActions;
}
