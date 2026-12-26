/**
 * On-demand loader for Steady hand code (`src/lib/hand/` + `steadyLasso`/`steadyShape`/`steadyEdgeKeep`).
 * Start-up code imports only this gateway and `steadyOptions.ts`, keeping `src/lib/hand/` out of boot chunks.
 */
export type SteadyRuntime = typeof import('./steadyRuntime');

let loaded: SteadyRuntime | null = null;
let loading: Promise<SteadyRuntime> | null = null;

/** Synchronous read when the lazy runtime has already arrived; null before first use finishes loading. */
export function steadyRuntimeIfLoaded(): SteadyRuntime | null {
  return loaded;
}

/** Loads the Steady runtime once; a failed load is forgotten so the next gesture retries. */
export function loadSteadyRuntime(): Promise<SteadyRuntime> {
  if (loaded) return Promise.resolve(loaded);
  return (loading ??= import('./steadyRuntime').then((mod) => {
    loaded = mod;
    return mod;
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  }));
}
