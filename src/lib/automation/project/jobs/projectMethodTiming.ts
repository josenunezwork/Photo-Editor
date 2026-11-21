const PREFIX = 'project-method:';

export function markProjectMethodTiming(phase: string): void {
  if (import.meta.env.DEV) performance.mark(`${PREFIX}${phase}`);
}

export function startProjectMethodTiming(phase: string, ordinal?: number): () => void {
  if (!import.meta.env.DEV) return () => undefined;
  const start = performance.now();
  return () => { performance.measure(`${PREFIX}${phase}`, { start, end: performance.now(), detail: ordinal }); };
}

export async function measureProjectMethodTiming<T>(phase: string, run: () => Promise<T>, ordinal?: number): Promise<T> {
  const finish = startProjectMethodTiming(phase, ordinal);
  try { return await run(); }
  finally { finish(); }
}
