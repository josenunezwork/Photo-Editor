/**
 * Byte budget for the effected-layer cache, kept in a dependency-free leaf so
 * both the GPU store (`OpExecutor`) and the retained-session estimator
 * (`documentTabs`) can agree on it without either importing the other.
 *
 * Before IMP17 this cache was the one genuinely uncapped retained-VRAM pool in
 * the engine — one persistent full-layer framebuffer per effected layer, held
 * for background document tabs too — and the per-tab session estimate did not
 * count it at all, so the 512 MiB tab gate systematically under-counted large
 * layered documents.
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
