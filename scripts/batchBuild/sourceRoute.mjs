// @ts-check
// How vite-node reads the source, in one place: the build asks this for every module and every import, a built worker asks
// it for what the build could not know, and its settings are what the freshness check compares. No rule about which file
// an import means may be written anywhere else in this folder.
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VITE_NODE = resolve(import.meta.dirname, '../../node_modules/vite-node/vite-node.mjs');

/** What vite-node's own command gives Vite; the repository's vite.config.ts supplies the rest. @param {string} root @returns {import('vite').InlineConfig} */
const settings = root => ({ root, logLevel: 'error', server: { hmr: false, watch: null } });

/** The server vite-node's command starts, without running anything. Close `server` when done. @param {string} root */
export async function openSourceRoute(root) {
  const [{ createServer }, { ViteNodeServer }] = await Promise.all([import('vite'), import('vite-node/server')]);
  const server = await createServer(settings(root));
  await server.environments.client.pluginContainer.buildStart();
  return { server, node: new ViteNodeServer(server) };
}

/**
 * Everything the evaluated settings say about which file an import means and what its code becomes. Values, not the text
 * of vite.config.ts, so a define read through any spelling, or from a data file, counts. A plugin counts by its name here
 * and by its source files in the manifest.
 * @param {import('vite').ResolvedConfig} config
 */
export function settingsDigest(config) {
  const { root, base, mode, isProduction, envDir, envPrefix, cacheDir, assetsInclude, define, resolve: resolving, esbuild, json, ssr } = config;
  const own = config.environments.ssr;
  const compared = { root, base, mode, isProduction, envDir, envPrefix, cacheDir, assetsInclude, define, resolving, esbuild, json, ssr,
    own: own && { define: own.define, resolve: own.resolve }, plugins: config.plugins.map(plugin => plugin.name) };
  return createHash('sha256').update(JSON.stringify(compared, (_key, value) =>
    value === undefined ? 'undefined' : typeof value === 'function' || value instanceof RegExp ? String(value) : value)).digest('hex');
}

// Run by built.ts, which must not wait for a promise: prints the digest of the settings as they are now.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { resolveConfig } = await import('vite');
  console.log(settingsDigest(await resolveConfig(settings(process.argv[2] ?? ''), 'serve')));
}
