/**
 * The two device limits every provider-free speculative render obeys.
 *
 * These thresholds were minted for the AX29 ghost stage and are now shared by
 * every surface that renders an uncommitted document for a person to look at:
 * the ghost storyboard, and the Canvas Reply strength handle. They live here,
 * away from the ghost stage's session state, so a second consumer can reuse the
 * numbers WITHOUT inheriting the ghost's global `lastRenderDurationMs` fuse —
 * that fuse is one shared session verdict, and a handle that tripped it would
 * silently withdraw the storyboard (and the reverse) for the rest of the tab.
 *
 * Pure module: no storage, no clock, no React, no canvas, and no module-level
 * mutable state of any kind. A caller owns its own fuse and simply asks these
 * predicates whether a source or a measured settle is out of bounds.
 *
 * Both comparisons are strictly greater-than, so exactly 24 MP and exactly
 * 4,000 ms remain eligible; that is the shipped ghost semantics, preserved
 * byte-for-byte by `agentGhostStage.ts`'s re-export.
 */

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
