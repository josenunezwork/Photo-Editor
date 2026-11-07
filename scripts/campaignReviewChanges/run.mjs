/** Offline comparison loader; the editor configuration and provider transports are never loaded. */
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

if (process.versions.node.split('.')[0] !== '24') throw new Error('campaign-compare-requires-node-24');
if (process.execArgv.length || process.env.NODE_OPTIONS || process.env.NODE_PATH || Object.keys(process.env).some(k => k.startsWith('DYLD_'))) {
  throw new Error('campaign-compare-runtime-options-refused');
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const controller = new AbortController();
const stop = () => controller.abort();
process.on('SIGINT', stop); process.on('SIGTERM', stop);
Object.defineProperty(globalThis, Symbol.for('campaign-editions.fixed-loader.v1'), {
  value: Object.freeze({ installation: null, signal: controller.signal, identityMs: 0 }),
});
const { createServer } = await import('vite');
const { ViteNodeServer } = await import('vite-node/server');
const { ViteNodeRunner } = await import('vite-node/client');
const server = await createServer({ configFile: false, envFile: false, root, mode: 'production', logLevel: 'error',
  cacheDir: resolve(root, 'node_modules/.campaign-compare-vite'),
  resolve: { alias: { '@': resolve(root, 'src') } },
  esbuild: { target: 'es2022', tsconfigRaw: JSON.stringify({ compilerOptions: { useDefineForClassFields: true, importsNotUsedAsValues: 'remove' } }) },
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] }, plugins: [],
});
try {
  const node = new ViteNodeServer(server);
  const runner = new ViteNodeRunner({ root, base: '/', fetchModule: id => node.fetchModule(id), resolveId: (id, importer) => node.resolveId(id, importer) });
  await runner.executeFile(resolve(root, 'scripts/campaignReviewChanges/cli.ts'));
} finally {
  await server.close(); process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
}
