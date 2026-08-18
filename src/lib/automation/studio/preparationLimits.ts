/**
 * The one place the Studio preparation budget is written down.
 *
 * It lives in its own leaf module because two modules must agree on it and
 * neither may import the other: `prepareCandidate.ts` enforces it when it
 * actually allocates pixels, and `candidates/compiler.ts` enforces the same
 * arithmetic at compile time so a layout the pipeline cannot prepare is refused
 * as an unsupported layout instead of surfacing later as a render failure.
 *
 * These are the exact values `prepareCandidate.ts` has always enforced. An
 * earlier, looser three-field variant (maxEdge 8192 / maxPixels 16e6) shipped on
 * the deleted `preparePublication.ts` chain; it is deliberately NOT carried here.
 * Widening any of these is a safety decision, not a refactor.
 *
 * These are numbers, not authority. Importing them grants nothing.
 */
export const STUDIO_PREPARATION_LIMITS_V1 = Object.freeze({
  maxCanvasEdge: 2_048,
  maxCanvasPixels: 4_194_304,
  maxSourcePixels: 16_777_216,
  maxSourceBytes: 64 * 1024 * 1024,
  maxPreparedBytes: 96 * 1024 * 1024,
});
