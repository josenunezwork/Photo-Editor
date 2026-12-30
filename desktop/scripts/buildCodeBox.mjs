// Builds the two files that the program box's own window loads (desktop/src/codeBox): its page's preload, and the worker
// that a program runs in, with the kit and ag-psd inside. They lie in the app beside main.js, so the web app carries none of it.

import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const DESKTOP = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
export const CODE_BOX_OUT = nodePath.join(DESKTOP, '..', '.tmp', 'desktop-build', 'codeBox');

/** `innerWall: false` is for the attacks only: it leaves out the lockdown in worker.ts. */
export async function buildCodeBox(outdir = CODE_BOX_OUT, { innerWall = true } = {}) {
  const shared = { bundle: true, minify: true, legalComments: 'none', logLevel: 'warning', logOverride: { 'empty-import-meta': 'silent' }, outdir, absWorkingDir: DESKTOP };
  await Promise.all([
    build({ ...shared, entryPoints: ['src/codeBox/pagePreload.ts'], platform: 'node', format: 'cjs', external: ['electron'] }),
    build({ ...shared, entryPoints: ['src/codeBox/worker.ts'], platform: 'browser', format: 'iife', target: 'chrome140', define: { PROGRAM_BOX_INNER_WALL: String(innerWall), 'import.meta.env.DEV': 'false' }, inject: ['../src/lib/automation/programBox/kit/bytesForJpeg.ts'] }),
  ]);
}

if (process.argv[1] && nodePath.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildCodeBox();
