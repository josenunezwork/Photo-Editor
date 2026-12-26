/** On-demand loader for Steady hand code so `src/lib/hand/` never enters start-up chunks. */
export type SteadyRuntime = typeof import('./steadyRuntime');

let loaded: SteadyRuntime | null = null;
let loading: Promise<SteadyRuntime> | null = null;

export const steadyRuntimeIfLoaded = (): SteadyRuntime | null => loaded;

export function loadSteadyRuntime(): Promise<SteadyRuntime> {
  if (loaded) return Promise.resolve(loaded);
  return (loading ??= import('./steadyRuntime').then((m) => ((loaded = m), m)).catch((e: unknown) => { loading = null; throw e; }));
}
