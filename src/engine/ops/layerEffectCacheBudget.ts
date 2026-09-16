/**
 * Byte budget for the effected-layer cache, kept in a dependency-free leaf so
 * both the GPU store (`OpExecutor`) and the retained-session estimator
 * (`documentTabs`) can agree on it without either importing the other.
 *
 * Uncapped, this is the largest retained-VRAM pool in the engine: one persistent
 * full-layer framebuffer per effected layer, held for background document tabs
 * too. Both consumers must count it, or the 512 MiB tab gate under-counts large
 * layered documents by exactly this pool.
 */

/** Cap on total VRAM retained by cached effected-layer framebuffers. */
export const LAYER_EFFECT_CACHE_BUDGET_BYTES = 256 * 1024 * 1024;

/**
 * Bytes one cached full-layer framebuffer retains. `halfFloat` selects the
 * RGBA16F working precision (8 B/px); the RGBA8 fallback used when
 * `EXT_color_buffer_float` is missing is 4 B/px.
 */
export function layerEffectCacheEntryBytes(width: number, height: number, halfFloat: boolean): number {
  const bytes = width * height * (halfFloat ? 8 : 4);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : 0;
}
