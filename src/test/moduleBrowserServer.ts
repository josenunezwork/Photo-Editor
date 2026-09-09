import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';

import { createServer, type ViteDevServer } from 'vite';

const documentPath = '/__module_browser_test__.html';
const documentHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="color-scheme" content="dark light">
  </head>
  <body><div id="root"></div></body>
</html>`;

/** Browser-native modules on the unstyled document used by the config-free tests.
 * Their old app entry requested CSS but never installed it; loading that stylesheet
 * here would change the inherited text and layout styles these cases actually prove.
 */
export async function startModuleBrowserServer(): Promise<{ server: ViteDevServer; url: string }> {
  const cacheRoot = resolve(process.cwd(), 'node_modules/.cache/module-browser');
  await mkdir(cacheRoot, { recursive: true });
  const cacheDir = await mkdtemp(resolve(cacheRoot, `${process.pid}-`));
  const server = await createServer({
    configFile: false,
    root: process.cwd(),
    cacheDir,
    logLevel: 'silent',
    // Config-free servers must mirror the alias used by browser-native imports.
    resolve: { alias: { '@': resolve(process.cwd(), 'src') } },
    server: { host: '127.0.0.1', port: 0 },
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
      // Wait for Vite and its optimizer to stop before removing their private cache.
      await rm(cacheDir, { recursive: true, force: true });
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
