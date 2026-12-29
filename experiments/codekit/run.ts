/**
 * Runs a program that was written from `PAGE.md` alone: its text is the body of a function with the kit's names in scope.
 * Paths are those of the folder it is started for. It is a developer's tool, no safe box: the program can do what Node can.
 *
 *   npx vite-node experiments/codekit/run.ts <folder> <program.js>…
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { change, cut, fill, measure, newFile, openFile, readPicture, resize, saveFile, savePicture } from './kit';

const kit = { change, cut, fill, measure, newFile, openFile, readPicture, resize, saveFile, savePicture };
const [folder, ...programs] = process.argv.slice(2);
if (!folder || !programs.length) throw new Error('Usage: run.ts <folder> <program.js>…');
const paths = programs.map((program) => resolve(program));
process.chdir(folder);
const Program = (async () => undefined).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<unknown>;
for (const path of paths) {
  if (paths.length > 1) console.log(`--- ${path.split('/').at(-1)!}`);
  try { await new Program(...Object.keys(kit), `'use strict';\n${readFileSync(path, 'utf8')}`)(...Object.values(kit)); }
  catch (error) { console.log(`FAILED: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}
