import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';

// A checkout in miniature: the real build and start-up over workers of a few lines each.
let root = '';
const file = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const builds = () => { try { return readdirSync(join(root, 'node_modules/.cache/gimpshop-batch')); } catch { return []; } };
const run = () => {
  const { VITEST: _vitest, NODE_ENV: _mode, ...clean } = process.env;
  const result = spawnSync(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/releaseCli.ts'], { cwd: root, encoding: 'utf8', env: clean });
  return { status: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
};

beforeAll(() => {
  mkdirSync('.tmp', { recursive: true });
  root = resolve(mkdtempSync('.tmp/batch-build-'));
  for (const name of ['build.mjs', 'built.ts', 'foundBuild.ts', 'manifest.mjs', 'workers.mjs']) cpSync(join('scripts/batchBuild', name), join(root, 'scripts/batchBuild', name));
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(resolve('node_modules/vite-node'), join(root, 'node_modules/vite-node'));
  file('vite.config.mjs', `export default { resolve: { alias: { '@': ${JSON.stringify(join(root, 'src'))} } } };`);
  file('package.json', '{ "type": "module", "version": "1.0.0" }');
  for (const name of ['batchPhotoWorker', 'releaseQualifyWorker', 'sharedObjectModel', 'editorRuntime']) file(`scripts/catalogue/${name}.ts`, 'export {};');
  file('scripts/catalogue/word.ts', "export const word = 'one';");
  // The run starts its worker the way the real pools do and prints what the worker says about itself.
  file('scripts/catalogue/methodWorker.ts', `import { readFileSync } from 'node:fs';
import { word } from '@/said';
import { builtEditorPage } from '../batchBuild/built';
process.send?.({ word, built: !process.argv[1]?.includes('vite-node'), page: builtEditorPage() !== null, dev: import.meta.env.DEV,
  args: process.argv.slice(2), beside: readFileSync(new URL('./beside.txt', import.meta.url), 'utf8') });`);
  file('scripts/catalogue/beside.txt', 'beside the source');
  file('scripts/catalogue/releaseCli.ts', `import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { workerProgram } from '../batchBuild/built';
const [program, ...args] = workerProgram(resolve(import.meta.dirname, 'methodWorker.ts'));
fork(program, [...args, '--method-worker']).once('message', worker => { console.log(JSON.stringify(worker)); });`);
  file('src/said/index.ts', "export { word } from '../../scripts/catalogue/word';");
});
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

it('runs built files only while they match the source, and says when it builds or cannot', () => {
  const saying = (word: string, built = true) => JSON.stringify({ word, built, page: built, dev: true, args: ['--method-worker'], beside: 'beside the source' });
  const first = run();
  expect(first, first.err).toMatchObject({ status: 0, out: saying('one') });
  expect(first.err).toContain('Batch files built from the current source');
  expect(run()).toEqual({ status: 0, out: saying('one'), err: '' });
  expect(builds()).toHaveLength(1);

  file('scripts/catalogue/word.ts', "export const word = 'two';");
  const edited = run();
  expect(edited.out).toBe(saying('two'));
  expect(edited.err).toContain('Batch files built');

  // The builder does not know this glob, so there is no build to run: the source answers, never the earlier build.
  file('scripts/catalogue/word.ts', "export const word = 'three'; export const all = () => import.meta.glob('./*.txt');");
  const refused = run();
  expect(refused.out).toBe(saying('three', false));
  expect(refused.err).toContain('could not be built (');
}, 60_000);
