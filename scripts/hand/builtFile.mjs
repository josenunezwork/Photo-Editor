// @ts-check
// One file holds a whole command, so that a program that calls it many times does not wait for the source to be translated
// each time. It is made again as soon as one of the files it was made from has another time or size.
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '../..');
const FOLDER = join(ROOT, 'node_modules/.cache/hand');
/** Decide how the source is read without being part of it. */
const ALWAYS = ['package.json', 'package-lock.json', 'tsconfig.json', 'scripts/hand/builtFile.mjs'];

/** @param {string} path */
const stamp = (path) => { const { mtimeMs, size } = statSync(join(ROOT, path)); return `${mtimeMs} ${size}`; };

/** @param {string} list */
function isFresh(list) {
  try {
    const { node, files } = /** @type {{ node: string, files: Record<string, string> }} */ (JSON.parse(readFileSync(list, 'utf8')));
    return node === process.version && Object.entries(files).every(([path, was]) => stamp(path) === was);
  } catch { return false; }
}

/** The built file for `entry` (from the root of the checkout), made now if there is none or a source is newer. @param {string} entry */
export async function builtFile(entry) {
  const name = entry.replace(/\W+/g, '-'), file = join(FOLDER, `${name}.mjs`), list = join(FOLDER, `${name}.json`);
  if (isFresh(list)) return file;
  const { build } = await import('esbuild');
  mkdirSync(FOLDER, { recursive: true });
  const started = Date.now(), { metafile, outputFiles } = await build({
    entryPoints: [join(ROOT, entry)], outfile: file, absWorkingDir: ROOT, bundle: true, write: false, metafile: true, logLevel: 'silent',
    format: 'esm', platform: 'node', target: 'node22', packages: 'external', sourcemap: 'inline', sourcesContent: false,
    define: { 'import.meta.env': '{"DEV":true,"PROD":false,"SSR":true,"MODE":"development","BASE_URL":"/"}' },
    plugins: [{
      // A file finds its neighbors (models, wasm) from where it lies in the source, not from where the built file lies.
      name: 'own-address',
      setup: (one) => one.onLoad({ filter: /\.[cm]?tsx?$/ }, ({ path }) => {
        const text = readFileSync(path, 'utf8');
        if (path.includes('/node_modules/') || !text.includes('import.meta.')) return undefined;
        if (/import\.meta\.glob/.test(text)) throw new Error(`${path} uses import.meta.glob, which only Vite knows`);
        return { loader: path.endsWith('x') ? 'tsx' : 'ts', contents: text.replaceAll('import.meta.url', JSON.stringify(pathToFileURL(path).href)).replaceAll('import.meta.dirname', JSON.stringify(resolve(path, '..'))) };
      }),
    }],
  });
  const files = [...new Set([...ALWAYS, ...Object.keys(metafile.inputs).filter((path) => !path.startsWith('<'))])];
  // A file saved while this was being built counts as newer.
  const stamps = Object.fromEntries(files.map((path) => [path, statSync(join(ROOT, path)).mtimeMs > started ? 'changed' : stamp(path)]));
  /** Several commands may start at once: each writes its own and puts it in place in one step. @param {string} path @param {string | Uint8Array} text */
  const put = (path, text) => { writeFileSync(`${path}.${process.pid}`, text); renameSync(`${path}.${process.pid}`, path); };
  put(file, outputFiles[0]?.contents ?? '');
  put(list, JSON.stringify({ node: process.version, files: stamps }));
  return file;
}
