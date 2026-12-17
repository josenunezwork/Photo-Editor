import type { Plugin } from 'vite';

/** A module that names a worker this way makes Vite bundle that worker while transforming the module. */
const WORKER_URL = /\bnew\s+(?:Worker|SharedWorker)\s*\(\s*new\s+URL\s*\(/;

/**
 * At most `limit` modules of the page build may be bundling their `new Worker(new URL(...))` workers at once.
 *
 * Vite bundles such a worker in a separate Rollup pass inside the transform of the module that names it, and holds that
 * pass's whole module graph until it ends. The project workers each reach about 500 modules and hold roughly 300 MB
 * while they build, so how many run together decides the build's peak memory: ten at once took a 4 GB heap past its
 * limit. Before this gate, only the order in which modules happened to be found kept them in two waves.
 *
 * The first plugin waits for a free place before the module's transforms run; the second, which runs after Vite's
 * worker transform, gives it back. A build that fails gives back every place and lets every waiting module through.
 */
export function workerBuildGate(limit: number): Plugin[] {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`workerBuildGate: limit must be a positive integer, not ${limit}`);
  const held = new Set<string>();
  const waiting: (() => void)[] = [];
  const next = () => {
    while (held.size < limit && waiting.length > 0) waiting.shift()?.();
  };
  return [
    {
      name: 'worker-build-gate:enter',
      apply: 'build',
      enforce: 'pre',
      buildStart() {
        held.clear();
      },
      async transform(code, id) {
        if (!WORKER_URL.test(code)) return null;
        while (held.size >= limit) await new Promise<void>((go) => waiting.push(go));
        held.add(id);
        return null;
      },
      buildEnd(error) {
        if (!error) return;
        held.clear();
        for (const go of waiting.splice(0)) go();
      },
    },
    {
      name: 'worker-build-gate:leave',
      apply: 'build',
      enforce: 'post',
      transform(_code, id) {
        if (held.delete(id)) next();
        return null;
      },
    },
  ];
}
