import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { createServer, type ViteDevServer } from 'vite';
import { repo } from './source';
import { closeServer } from './serverLifecycle';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe('installed Vite scan cancellation ownership', () => {
  it('drains a real scan and its later optimizer build before removing the owned directory', async () => {
    const root = await mkdtemp(join(repo, 'scripts/featureProjects/workingSet/.lifecycle-test-'));
    const scanning = deferred(), releaseScan = deferred(), optimizing = deferred(), releaseBuild = deferred();
    let starts = 0, removalStarted = false, removed = false, server: ViteDevServer | undefined, closing: Promise<void> | undefined;
    try {
      await writeFile(join(root, 'index.html'), '<script type="module" src="/entry.js"></script>');
      await writeFile(join(root, 'entry.js'), 'import React from "react"; console.log(React);');
      server = await createServer({ root, configFile: false, envFile: false, logLevel: 'silent',
        cacheDir: join(root, 'cache'), server: { middlewareMode: true, hmr: false, watch: null },
        optimizeDeps: { include: ['react'], esbuildOptions: { plugins: [{ name: 'controlled-optimizer-lifecycle', setup(build) {
          build.onStart(async () => {
            starts++;
            if (starts === 1) { scanning.resolve(); await releaseScan.promise; }
            else { optimizing.resolve(); await releaseBuild.promise; }
          });
        } }] } } });
      await scanning.promise;
      closing = closeServer(server, async () => { removalStarted = true; await rm(root, { recursive: true, force: true }); removed = true; });
      releaseScan.resolve();
      await optimizing.promise;
      await setImmediate();
      expect(removalStarted).toBe(false);
      await access(root);
      releaseBuild.resolve(); await closing;
      expect(removed).toBe(true); expect(starts).toBeGreaterThanOrEqual(2);
      await expect(access(root)).rejects.toThrow();
    } finally {
      releaseScan.resolve(); releaseBuild.resolve();
      if (closing) await closing;
      else await closeServer(server, () => rm(root, { recursive: true, force: true }));
    }
  }, 15000);
});
