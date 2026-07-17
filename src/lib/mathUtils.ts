// Shared numeric clamp helpers. Consolidated from per-module copies so the same
// clamping semantics are guaranteed everywhere they are used.

/** Clamp `value` into the inclusive `[min, max]` range. */
export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Clamp into `[min, max]`, treating a non-finite `value` (NaN/±Infinity) as `min`. */
export function clampFinite(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

/** Clamp `value` into the inclusive `[0, 1]` range. */
export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
