import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';

// A checkout in miniature: the real build and start-up over workers of a few lines each.
let root = '';
const file = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const builds = () => { try { return readdirSync(join(root, 'node_modules/.cache/gimpshop-batch')); } catch { return []; } };
const config = (more: string) => `export default { ${more} resolve: { alias: { '@': ${JSON.stringify(join(root, 'src'))} } } };`;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** One line for each build that was started: how many other processes had marked its folder when it ended. */
const buildLog = () => { try { return readFileSync(join(root, 'builds.log'), 'utf8').trim().split('\n'); } catch { return []; } };
const run = (setting: Record<string, string> = {}) => {
  const { VITEST: _vitest, NODE_ENV: _mode, ...clean } = process.env;
  const result = spawnSync(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/releaseCli.ts'], { cwd: root, encoding: 'utf8', env: { ...clean, ...setting } });
  return { status: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
};

beforeAll(() => {
  mkdirSync('.tmp', { recursive: true });
  root = resolve(mkdtempSync('.tmp/batch-build-'));
  for (const name of ['build.mjs', 'built.ts', 'foundBuild.ts', 'manifest.mjs', 'workers.mjs']) cpSync(join('scripts/batchBuild', name), join(root, 'scripts/batchBuild', name));
  const builder = readFileSync('scripts/batchBuild/build.mjs', 'utf8');
  file('scripts/batchBuild/build.mjs', `import { appendFileSync, readdirSync } from 'node:fs';
if (process.argv[2]) process.on('exit', () => {
  appendFileSync('builds.log', readdirSync(process.argv[2] + '/running').filter(pid => Number(pid) !== process.pid).length + '\\n');
});
${builder}`);
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(resolve('node_modules/vite-node'), join(root, 'node_modules/vite-node'));
  file('vite.config.mjs', config(''));
  file('package.json', '{ "type": "module", "version": "1.0.0" }');
  for (const name of ['batchPhotoWorker', 'releaseQualifyWorker', 'sharedObjectModel', 'editorRuntime']) file(`scripts/catalogue/${name}.ts`, 'export {};');
  file('scripts/catalogue/word.ts', "export const word = 'one';");
  // The run starts its worker the way the real pools do and prints what the worker says about itself.
  file('scripts/catalogue/methodWorker.ts', `import { readFileSync } from 'node:fs';
import { word } from '@/said';
import { builtEditorPage } from '../batchBuild/built';
process.send?.({ word: typeof __SAID__ === 'string' ? __SAID__ : word, built: !process.argv[1]?.includes('vite-node'), page: builtEditorPage() !== null, dev: import.meta.env.DEV,
  args: process.argv.slice(2), beside: readFileSync(new URL('./beside.txt', import.meta.url), 'utf8') });`);
  file('scripts/catalogue/beside.txt', 'beside the source');
  file('scripts/catalogue/releaseCli.ts', `import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { workerProgram } from '../batchBuild/built';
const start = () => workerProgram(resolve(import.meta.dirname, 'methodWorker.ts'));
const [program, ...args] = start();
// A later stage of the same run asks again.
if (process.env.LATER_STAGE) { const now = performance.now.bind(performance); performance.now = () => now() + 60_000; start(); }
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

  // `src/said.ts` wins over `src/said/index.ts`, though nothing the build read has changed.
  file('src/said.ts', "export const word = 'beside the folder';");
  const beside = run();
  expect(beside.out).toBe(saying('beside the folder'));
  expect(beside.err).toContain('Batch files built');

  // A define of the Vite settings reaches the built worker as it reaches the source.
  file('vite.config.mjs', config("define: { __SAID__: JSON.stringify(process.env.SAID ?? 'from the settings') },"));
  expect(run().out).toBe(saying('from the settings'));
  expect(run({ SAID: 'from the environment' }).out).toBe(saying('from the environment'));
  file('vite.config.mjs', config(''));
  rmSync(join(root, 'src/said.ts'));

  // Every build was marked by the run that asked for it while it was being made, and no mark outlives its run.
  expect(new Set(buildLog())).toEqual(new Set(['1']));
  expect(builds().flatMap(name => readdirSync(join(root, 'node_modules/.cache/gimpshop-batch', name, 'running')).filter(pid => alive(Number(pid))))).toEqual([]);

  // The builder does not know this glob, so there is no build to run: the source answers, never the earlier build.
  file('scripts/catalogue/word.ts', "export const word = 'three'; export const all = () => import.meta.glob('./*.txt');");
  const [folders, started] = [builds(), buildLog().length];
  const refused = run({ LATER_STAGE: '1' });
  expect(refused.out).toBe(saying('three', false));
  expect(refused.err).toMatch(/could not be built \(.*scripts\/catalogue\/word\.ts/);
  // The failed build is tried once a run and leaves nothing behind.
  expect(buildLog()).toHaveLength(started + 1);
  expect(builds().sort()).toEqual(folders.sort());
}, 120_000);
