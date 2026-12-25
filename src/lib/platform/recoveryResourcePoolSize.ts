const MIN_POOL_SIZE = 1;
const MAX_POOL_SIZE = 4;
const DEFAULT_HARDWARE_CONCURRENCY = 4;

/**
 * Bounded pool size for parallel recovery and snapshot pixel codecs:
 * `max(1, min(4, floor(hardwareConcurrency / 2)))`. Capping at 4 keeps peak
 * transient decoded RAM near 450 MB on 24 MP multi-layer documents.
 */
export function getRecoveryResourcePoolSize(): number {
  const cores = typeof navigator !== 'undefined'
    && typeof navigator.hardwareConcurrency === 'number'
    && Number.isFinite(navigator.hardwareConcurrency)
    && navigator.hardwareConcurrency > 0
    ? navigator.hardwareConcurrency
    : DEFAULT_HARDWARE_CONCURRENCY;
  return Math.max(MIN_POOL_SIZE, Math.min(MAX_POOL_SIZE, Math.floor(cores / 2)));
}
