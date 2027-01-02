// @ts-check
/**
 * The command as one piece of code, made anew at each start: that takes a third of a second, and vite-node takes six to load the same thousand files
 * one by one. Nothing of it is kept or written to the disk, so it is never an old one.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as nodeModule from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ENTRY = new URL('askCli.ts', import.meta.url).href, ROOT = fileURLToPath(new URL('../../..', import.meta.url));
/** As vite-node has it. */
const VITE_ENV = JSON.stringify({ BASE_URL: '/', DEV: true, MODE: 'development', PROD: false, SSR: true });

/** @type {import('esbuild').Plugin} Each file goes on finding what lies beside it, and node finds a file of a package that is named without its ending. */
const OWN_PLACE = { name: 'own-place', setup: (on) => {
  const { resolve } = nodeModule.createRequire(ENTRY);
  on.onResolve({ filter: /^(?:@[a-z][^/]*\/)?[a-z][^/:]*\/(?:.*\/)?[^/.]+$/ }, ({ path }) => { try { return { path: pathToFileURL(resolve(path)).href, external: true }; } catch { return null; } });
  on.onLoad({ filter: /\.(?:ts|tsx|mjs)$/ }, async ({ path }) => {
    const text = await readFile(path, 'utf8');
    if (!/import\.meta\.(?:url|dirname)/u.test(text)) return null;
    return { loader: path.endsWith('.mjs') ? 'js' : path.endsWith('.tsx') ? 'tsx' : 'ts', contents: text.replaceAll('import.meta.url', () => JSON.stringify(pathToFileURL(path).href)).replaceAll('import.meta.dirname', () => JSON.stringify(dirname(path))) };
  });
} };

async function made() {
  const { build, stop } = await import('esbuild');
  try {
    const { outputFiles: [{ contents }] } = await build({
      absWorkingDir: ROOT, entryPoints: [fileURLToPath(ENTRY)], bundle: true, write: false, platform: 'node', format: 'esm', target: 'node22', packages: 'external', logLevel: 'silent',
      alias: { '@': `${ROOT}src` }, define: { 'import.meta.env': VITE_ENV }, plugins: [OWN_PLACE],
    });
    return contents;
  } finally { await stop(); }
}

/** Runs askCli.ts. False, with nothing begun, where this node is too old to take code that lies in no file: then the files have to be loaded one by one. */
export async function runInOnePiece() {
  const { registerHooks } = nodeModule;
  if (typeof registerHooks !== 'function') return false;
  const code = await made();
  // What the tools of this very code made may be kept under it.
  Reflect.set(globalThis, Symbol.for('gimpshop.ask.code'), createHash('sha256').update(code).digest('hex'));
  const whole = `${ENTRY}?whole`;
  registerHooks({ load: (url, context, next) => (url === whole ? { format: 'module', source: code, shortCircuit: true } : next(url, context)) });
  await import(whole);
  return true;
}
