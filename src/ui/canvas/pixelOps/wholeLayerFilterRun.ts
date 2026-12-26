import { resampleBilinearUncached, type CarveImage } from '@/lib/bilinearResample';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';

import type { WholeLayerFilterSpec } from './wholeLayerFilterSpec';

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
 *   the caller's own width/height/byteLength check rejects it, instead of being
 *   silently resampled into a plausible-looking buffer.
 *
 * Fully synchronous, and now **entirely inside the Worker** (GR1 Lane H). It was previously
 * called on the main thread from `runWholeLayerPixelOp`, between the readback and the checked
 * transaction; that is the freeze this lane removed. The transaction contract is unchanged and
 * still admits no yield — it simply begins after the worker's result has come back and been
 * revalidated, rather than after a synchronous kernel returned.
 */
export function applyWholeLayerFilter(
  spec: WholeLayerFilterSpec,
  image: CarveImage,
  params: EditorCommandParameters = {},
  preserveAlpha = false,
): CarveImage {
  const declared = spec.workingEdge;
  const longEdge = Math.max(image.width, image.height);
  if (declared === undefined) return spec.process(image, params, preserveAlpha);

  const cap = Math.max(MIN_WORKING_EDGE, Math.floor(declared));
  if (longEdge <= cap) return spec.process(image, params, preserveAlpha);

  const scale = cap / longEdge;
  const workWidth = Math.max(1, Math.round(image.width * scale));
  const workHeight = Math.max(1, Math.round(image.height * scale));
  const processed = spec.process(resampleBilinearUncached(image, workWidth, workHeight), params, preserveAlpha);
  if (processed.width !== workWidth || processed.height !== workHeight) {
    return processed;
  }

  const restored = resampleBilinearUncached(processed, image.width, image.height);
  if (preserveAlpha) {
    for (let i = 0; i < restored.data.length; i += 4) {
      const a = image.data[i + 3]!;
      if (a === 0) {
        restored.data[i] = image.data[i]!;
        restored.data[i + 1] = image.data[i + 1]!;
        restored.data[i + 2] = image.data[i + 2]!;
        restored.data[i + 3] = 0;
      } else {
        restored.data[i + 3] = a;
      }
    }
  } else {
    for (let a = 3; a < restored.data.length; a += 4) {
      restored.data[a] = image.data[a];
    }
  }
  return restored;
}
