/** Pure source-size and settle-time limits for uncommitted document previews. */

/** Largest source a speculative render may be offered for, in megapixels. */
export const AGENT_SPECULATIVE_RENDER_MAX_SOURCE_MEGAPIXELS_V1 = 24;

/** The same limit in pixels, so callers never re-derive the multiplication. */
export const AGENT_SPECULATIVE_RENDER_MAX_SOURCE_PIXELS_V1 =
  AGENT_SPECULATIVE_RENDER_MAX_SOURCE_MEGAPIXELS_V1 * 1_000_000;

/** Longest a single speculative frame may take before the surface withdraws. */
export const AGENT_SPECULATIVE_RENDER_BUDGET_MS_V1 = 4_000;

/**
 * Whether a source document is too large to render speculatively. A missing or
 * non-finite dimension counts as too large: an unmeasurable source is never
 * admitted on the optimistic branch.
 */
export function agentSpeculativeRenderSourceTooLargeV1(
  document: Readonly<{ width: number; height: number }> | null | undefined,
): boolean {
  if (!document) return true;
  const { width, height } = document;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return true;
  return width * height > AGENT_SPECULATIVE_RENDER_MAX_SOURCE_PIXELS_V1;
}

/**
 * Whether a measured settle duration exceeds the budget. A non-finite or
 * negative measurement counts as too slow — an unmeasurable frame is treated
 * as the worst case, never as a pass.
 */
export function agentSpeculativeRenderSettleTooSlowV1(durationMs: number): boolean {
  if (!Number.isFinite(durationMs) || durationMs < 0) return true;
  return durationMs > AGENT_SPECULATIVE_RENDER_BUDGET_MS_V1;
}
