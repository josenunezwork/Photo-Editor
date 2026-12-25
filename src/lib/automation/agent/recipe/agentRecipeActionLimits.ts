/** Shared scalar bounds stay independent of Agent admission and execution imports. */
export const AGENT_RECIPE_ACTION_LIMITS_V1 = Object.freeze({
  maxCanvasEdge: 16_384,
  maxCanvasPixels: 64_000_000,
  // RGBA16F source plus a conservative compositor working set allowance.
  maxEstimatedGpuBytes: 1_073_741_824,
  maxTextCharacters: 1_024,
  minFontSize: 6,
  maxFontSize: 2_000,
  minFontWeight: 1,
  maxFontWeight: 1_000,
  minFontStretch: 50,
  maxFontStretch: 200,
  minLetterSpacing: -20,
  maxLetterSpacing: 80,
  minLineHeight: 0.5,
  maxLineHeight: 3,
});
