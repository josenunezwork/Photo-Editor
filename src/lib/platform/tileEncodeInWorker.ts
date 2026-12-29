import type { encodeTilesInWorker as encodeTilesInPool } from './tileEncodeClient';

/**
 * What `tileEncodeClient` comes to inside a worker: no pool, so `tileStore` encodes in place. Worker builds take this file
 * for it (`sharedCodecWorkersInWorkerPass`), because workers only read saved tiles and need not carry the pool.
 */
export const encodeTilesInWorker: typeof encodeTilesInPool = () => Promise.resolve(null);
