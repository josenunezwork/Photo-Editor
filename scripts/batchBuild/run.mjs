// @ts-check
// Starts a batch worker from a build folder: vite-node's own runner, given the code and the addresses the build took from
// vite-node's server (build.mjs), so a built worker loads the modules, in the order and with the package rules, that
// `vite-node <source>` would. What the build could not know, an import whose name is made while running, is read from the
// source now, as vite-node does. A folder that cannot be opened starts the worker from source.
//   node scripts/batchBuild/run.mjs <build folder> <worker's .ts file> [arguments]
import { existsSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CODE_FILE, INDEX_FILE, MAPS_FILE, SOURCE_INSTEAD } from './manifest.mjs';
import { VITE_NODE, openSourceRoute } from './sourceRoute.mjs';

const [program = '', , folder = '', source = '', ...args] = process.argv;

/** Files kept open, so a build folder deleted during a run does not stop a worker that has started. */
function openBuild() {
  try {
    /** @type {{ root: string, base: string, mode: string, envDir: string, modules: Record<string, { externalize?: string, code: [number, number], map: [number, number] }>, resolved: Record<string, Record<string, string>> }} */
    const index = JSON.parse(readFileSync(join(folder, INDEX_FILE), 'utf8'));
    return { index, code: openSync(join(folder, CODE_FILE), 'r'), maps: openSync(join(folder, MAPS_FILE), 'r') };
  } catch (error) {
    console.error(`The built batch files are gone or cannot be read (${error instanceof Error ? error.message : error}). ${SOURCE_INSTEAD}`);
    return null;
  }
}

/** @param {number} file @param {[number, number]} place */
function read(file, [start, length]) {
  const bytes = Buffer.allocUnsafe(length);
  for (let done = 0; done < length;) {
    const count = readSync(file, bytes, done, length - done, start + done);
    if (count === 0) throw new Error('The built batch files are damaged');
    done += count;
  }
  return bytes.toString('utf8');
}

/** @param {NonNullable<ReturnType<typeof openBuild>>} build */
async function runBuilt({ index, code, maps }) {
  const [{ ViteNodeRunner }, { createHotContext }, { installSourcemapsSupport }, { isNodeBuiltin, normalizeModuleId, toFilePath }] = await Promise.all([
    import('vite-node/client'), import('vite-node/hmr'), import('vite-node/source-map'), import('vite-node/utils')]);
  if (['.env', '.env.local', `.env.${index.mode}`, `.env.${index.mode}.local`].some(name => existsSync(join(index.envDir, name)))) {
    for (const [name, value] of Object.entries((await import('vite')).loadEnv(index.mode, index.envDir, ''))) process.env[name] ??= value;
  }
  /** @type {ReturnType<typeof openSourceRoute> | undefined} */
  let live;
  const fromSource = () => live ??= openSourceRoute(index.root);
  installSourcemapsSupport({ getSourceMap: path => {
    const map = index.modules[normalizeModuleId(path)]?.map;
    return map?.[1] ? JSON.parse(read(maps, map)) : null;
  } });
  const runner = new ViteNodeRunner({
    root: index.root, base: index.base,
    async fetchModule(id) {
      // `/src/a.ts` or the whole path: vite-node's server keeps a module under its path too.
      const key = normalizeModuleId(toFilePath(id, index.root).path);
      const found = index.modules[key];
      if (found) return found.externalize ? { externalize: found.externalize } : { code: read(code, found.code) };
      return isNodeBuiltin(key) ? { externalize: key } : (await fromSource()).node.fetchModule(id);
    },
    async resolveId(id, importer) {
      const found = index.resolved[normalizeModuleId(importer ?? '')]?.[id];
      return found ? { id: found } : (await fromSource()).node.resolveId(id, importer);
    },
    // Without a file watcher vite-node has no emitter either.
    createHotContext: (own, url) => createHotContext(own, /** @type {never} */ (undefined), [source], url),
  });
  await runner.executeId('/@vite/env');
  await runner.executeFile(source);
}

// What vite-node leaves for the program it runs.
process.argv = [program, VITE_NODE, ...args];
process.env.NODE_ENV ??= 'development';
const build = openBuild();
// Not awaited, as in vite-node: a rejection ends the process the same way.
if (build) void runBuilt(build);
else {
  process.argv.splice(2, 0, source);
  void import(pathToFileURL(VITE_NODE).href);
}
