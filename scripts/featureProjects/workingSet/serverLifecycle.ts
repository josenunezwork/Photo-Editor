import type { ViteDevServer } from 'vite';

/** Drain scan-created optimizer work before Vite captures its close-time cancellation handles. */
export async function drainServer(server: ViteDevServer) {
  for (const environment of Object.values(server.environments)) {
    const optimizer = environment.depsOptimizer;
    if (!optimizer) continue;
    await optimizer.scanProcessing;
    await environment.waitForRequestsIdle();
    // Processing promises settle after the optimizer publishes or cancels each discovered batch.
    await Promise.all(Object.values(optimizer.metadata.discovered).map(dep => dep.processing));
  }
}

/** A failed drain retains the owned directory because its writers have not proved quiescence. */
export async function closeServer(server: ViteDevServer | undefined, remove: () => Promise<void>, stopRequests: () => Promise<void> = async () => {}) {
  const errors: unknown[] = [];
  try { await stopRequests(); } catch (error) { errors.push(error); }
  if (server) {
    try { await drainServer(server); } catch (error) { errors.push(error); }
    try { await server.close(); } catch (error) { errors.push(error); }
  }
  if (!errors.length) {
    try { await remove(); } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, `working-set server cleanup failed: ${errors.map(String).join('; ')}`);
}
