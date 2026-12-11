export function parseVitestTune(value: string | undefined | null): { sourceWorkers?: number; browserForks?: number } | null;
export function vitestTunedPoolOptions(env?: Record<string, string | undefined>): { threads?: Record<string, number>; forks?: Record<string, number> } | null;
export function applyVitestTune<T extends { test?: { poolOptions?: Record<string, Record<string, unknown>> } }>(config: T, env?: Record<string, string | undefined>): T;
