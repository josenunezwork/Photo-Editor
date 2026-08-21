import type { CanvasActionOutcome, CanvasMutationOptions } from '@/lib/automation/agent/canvasPort';
import { resampleBilinear, type CarveImage } from '@/lib/seamCarving';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';

import type { WholeLayerFilterSpec } from './wholeLayerFilterRegistry';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

type RunWholeLayerPixelOp = (
  spec: WholeLayerFilterSpec,
  method: WholeLayerFilterMethod,
  params: EditorCommandParameters,
  options?: CanvasMutationOptions,
) => Promise<CanvasActionOutcome>;

/**
 * The 22 method names, taken from the registry's *type* via a type-only `import()`.
 *
 * `WHOLE_LAYER_FILTERS` carries 22 whole-layer CPU implementations (CLAHE, non-local means, SLIC,
 * low-poly, …) that nothing needs before first paint, so its value is loaded on first use — see
 * `createWholeLayerFilterActions`. A `typeof import(...)` type is erased entirely by the compiler,
 * so this keeps the exact key union — and therefore the exact `WholeLayerFilterActions` shape the
 * agent gateway is structurally assigned to — with no runtime edge to the pixel math.
 *
 * The runtime key list comes from the already-eager `WHOLE_LAYER_FILTER_PARAMS`, whose keys are
 * asserted identical to the registry's in both directions by `wholeLayerFilterParams.test.ts`
 * and again by `wholeLayerFilterActions.test.ts`.
 */
type WholeLayerFilterMethod = keyof (typeof import('./wholeLayerFilterRegistry'))['WHOLE_LAYER_FILTERS'];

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
let filterRegistry: Promise<typeof import('./wholeLayerFilterRegistry')> | null = null;

/**
 * First-use loader for the 22 whole-layer CPU filters.
 *
 * The chunk lives under `dist/assets/`, so it is install-precached and works offline on a cold
 * first open — this defers *when* the bytes are parsed, not *whether* they are shipped. The
 * promise is memoized so the second filter in a batch recipe does not re-enter the module map.
 */
function loadWholeLayerFilters(): Promise<typeof import('./wholeLayerFilterRegistry')> {
  filterRegistry ??= import('./wholeLayerFilterRegistry');
  return filterRegistry;
}

export function createWholeLayerFilterActions(run: RunWholeLayerPixelOp): WholeLayerFilterActions {
  return Object.fromEntries(
    (Object.keys(WHOLE_LAYER_FILTER_PARAMS) as WholeLayerFilterMethod[]).map((method) => [
      method,
      // The await lands BEFORE `run`, never inside it: the runner's transaction contract
      // (readback → process → checked snapshots → history witness) still admits no interleaved
      // event, and the mutation-authority assertions it performs now run strictly closer to the
      // mutation than they did when the registry was eager.
      async (options?: CanvasMutationOptions, params?: EditorCommandParameters) => {
        const { WHOLE_LAYER_FILTERS } = await loadWholeLayerFilters();
        return run(
          WHOLE_LAYER_FILTERS[method],
          method,
          params ?? WHOLE_LAYER_FILTER_PARAMS[method]?.defaults ?? {},
          options,
        );
      },
    ]),
  ) as WholeLayerFilterActions;
}
