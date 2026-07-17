/**
 * Shared runtime type guards.
 */

/**
 * Narrows an unknown value to a plain record (`Record<string, unknown>`).
 *
 * Excludes `null` and arrays, so callers can safely index string keys without
 * accidentally treating an array as an object bag.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
