export function parseVitestTune(value: string | undefined | null): { sourceWorkers?: number; browserForks?: number } | null;
export function vitestTunedPoolOptions(env?: Record<string, string | undefined>): { threads?: Record<string, number>; forks?: Record<string, number> } | null;
export function applyVitestTune<T extends { test?: Record<string, any> }>(config: T, env?: Record<string, string | undefined>): T;
