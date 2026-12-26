import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { createServer, type ViteDevServer } from 'vite';

const documentPath = '/__module_browser_test__.html';
const cacheDirPrefix = 'gimpshop-module-browser-';
const cacheDirPattern = /^gimpshop-module-browser-([1-9]\d*)-/;
const maxPosixPid = 0x7fffffff;
const documentHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="color-scheme" content="dark light">
  </head>
  <body><div id="root"></div></body>
</html>`;

function isProcessAlive(pid: number): boolean {
  // Reject values outside signed 32-bit PIDs so kill(pid, 0) never wraps to 0 or a negative group.
  if (!Number.isSafeInteger(pid) || pid < 1 || pid > maxPosixPid) return true;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === 'EPERM';
  }
}

async function sweepStaleCacheDirs(tempRoot: string): Promise<void> {
  const entries = await readdir(tempRoot, { withFileTypes: true }).catch(() => []);
  await Promise.all(entries.map(async (entry) => {
    if (!entry.isDirectory()) return;
    const match = cacheDirPattern.exec(entry.name);
    if (!match) return;
    if (isProcessAlive(Number(match[1]))) return;
    await rm(join(tempRoot, entry.name), { recursive: true, force: true }).catch(() => undefined);
  }));
}

/** Browser-native modules on the unstyled document used by the config-free tests.
 * Their old app entry requested CSS but never installed it; loading that stylesheet
 * here would change the inherited text and layout styles these cases actually prove.
 */
export async function startModuleBrowserServer(): Promise<{ server: ViteDevServer; url: string }> {
  // Keep Vite optimizer caches in os.tmpdir() so crashed workers never bloat node_modules/.cache.
  const tempRoot = await realpath(tmpdir()).catch(() => tmpdir());
  await sweepStaleCacheDirs(tempRoot);
  const cacheDir = await mkdtemp(join(tempRoot, `${cacheDirPrefix}${process.pid}-`));
  const server = await createServer({
    configFile: false,
    root: process.cwd(),
    cacheDir,
    logLevel: 'silent',
    // Config-free servers must mirror the alias used by browser-native imports.
    resolve: { alias: { '@': resolve(process.cwd(), 'src') } },
    // A merge just before or during a run rewrites files. Told of it, Vite gives them a second address, and the page then
    // holds two copies of one module: the store a test fills is no longer the one the app reads.
    server: { host: '127.0.0.1', port: 0, watch: null },
    plugins: [{
      name: 'module-browser-document',
      configureServer(vite) {
        vite.middlewares.use((request, response, next) => {
          if (request.url !== documentPath) return next();
          response.setHeader('Content-Type', 'text/html; charset=utf-8');
          response.end(documentHtml);
        });
      },
    }],
  }).catch(async (error: unknown) => {
    await rm(cacheDir, { recursive: true, force: true });
    throw error;
  });
  const close = server.close.bind(server);
  server.close = async () => {
    try {
      await close();
    } finally {
      // The optimizer can still be writing after Vite closes, so retry; whatever is left, the next run sweeps.
      await rm(cacheDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOTEMPTY') throw error;
      });
    }
  };
  try {
    await server.listen();
    const origin = server.resolvedUrls?.local[0];
    if (!origin) throw new Error('Vite did not expose a local browser-test URL.');
    return { server, url: new URL(documentPath, origin).href };
  } catch (error) {
    await server.close().catch(() => undefined);
    throw error;
  }
}
