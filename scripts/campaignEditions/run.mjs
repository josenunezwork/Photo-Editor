/** Fixed offline loader for reusable campaign editions. No editor config, dotenv, npm or Git discovery. */
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { captureInstallation } from './core/installation.mjs';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const legacyFlags = process.argv[2]?.startsWith('-') && process.argv[2] !== '--help';
if (legacyFlags || process.execArgv.length || process.env.NODE_OPTIONS || process.env.NODE_PATH || Object.keys(process.env).some(k => k.startsWith('DYLD_'))) {
  if (process.argv.some(arg => arg === '--reuse-release' || arg.startsWith('--reuse-release='))) {
    throw new Error('campaign-fixed-loader: injected runtime options refused');
  }
  const args = process.argv.slice(2);
  const legacy = spawnSync(process.execPath, [...process.execArgv, resolve(root, 'node_modules/vite-node/vite-node.mjs'),
    resolve(root, 'scripts/campaignEditions/cli.ts'), ...args], { stdio: 'inherit', env: process.env });
  if (legacy.error) throw legacy.error;
  process.exit(legacy.status ?? 1);
}
const home = process.env.HOME, temporary = process.env.TMPDIR;
process.env = { HOME: home, ...(temporary ? { TMPDIR: temporary } : {}), PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', TZ: 'UTC', NODE_ENV: 'production' };
process.chdir(root);
const controller = new AbortController();
const stop = () => controller.abort();
process.on('SIGINT', stop); process.on('SIGTERM', stop);
const start = performance.now();
const installation = process.argv[2] === 'prepare' ? await captureInstallation(root) : null;
Object.defineProperty(globalThis, Symbol.for('campaign-editions.fixed-loader.v1'), {
  value: Object.freeze({ installation, signal: controller.signal, identityMs: performance.now() - start }), configurable: false, writable: false,
});
const { createServer } = await import('vite');
const { ViteNodeServer } = await import('vite-node/server');
const { ViteNodeRunner } = await import('vite-node/client');
const server = await createServer({ configFile: false, envFile: false, root, mode: 'production', logLevel: 'error',
  cacheDir: resolve(root, 'node_modules/.campaign-vite'),
  resolve: { alias: { '@': resolve(root, 'src') } },
  esbuild: { target: 'es2022', tsconfigRaw: JSON.stringify({ compilerOptions: { useDefineForClassFields: true, importsNotUsedAsValues: 'remove' } }) },
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] }, plugins: [],
});
try {
  const node = new ViteNodeServer(server);
  const runner = new ViteNodeRunner({ root, base: '/', fetchModule: id => node.fetchModule(id), resolveId: (id, importer) => node.resolveId(id, importer) });
  await runner.executeFile(resolve(root, 'scripts/campaignEditions/cli.ts'));
} finally {
  await server.close(); process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
}
