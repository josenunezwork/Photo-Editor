/** Pure source-size and settle-time limits for uncommitted document previews. */

/** Largest source a speculative render may be offered for, in megapixels. */
export const AGENT_SPECULATIVE_RENDER_MAX_SOURCE_MEGAPIXELS_V1 = 24;

/** The same limit in pixels, so callers never re-derive the multiplication. */
export const AGENT_SPECULATIVE_RENDER_MAX_SOURCE_PIXELS_V1 =
  AGENT_SPECULATIVE_RENDER_MAX_SOURCE_MEGAPIXELS_V1 * 1_000_000;
