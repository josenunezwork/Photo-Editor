import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';

// A checkout in miniature: the real build and start-up over workers of a few lines each.
let root = '';
const file = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root });
/** Built files are only for committed code. */
const commit = () => { git('add', ...readdirSync(root).filter(name => name !== '.git' && name !== 'node_modules' && name !== '.env')); git('commit', '-qm', 'change'); };
const builds = () => { try { return readdirSync(join(root, CACHE)); } catch { return []; } };
const CACHE = 'node_modules/.cache/gimpshop-batch';
const config = (more: string, before = '') => `${before}export default { ${more} resolve: { alias: { '@': ${JSON.stringify(join(root, 'src'))} } } };`;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** One line for each build that was started: how many other processes had marked its folder when it ended. */
const buildLog = () => { try { return readFileSync(join(root, 'node_modules/builds.log'), 'utf8').trim().split('\n'); } catch { return []; } };
const run = (setting: Record<string, string> = {}) => {
  const { VITEST: _vitest, NODE_ENV: _mode, ...clean } = process.env;
  const result = spawnSync(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/releaseCli.ts'], { cwd: root, encoding: 'utf8', env: { ...clean, ...setting } });
  return { status: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
};

beforeAll(() => {
  mkdirSync('.tmp', { recursive: true });
  root = resolve(mkdtempSync('.tmp/batch-build-'));
  for (const name of ['build.mjs', 'built.ts', 'checkout.mjs', 'editorPage.mjs', 'foundBuild.ts', 'manifest.mjs', 'run.mjs', 'sourceRoute.mjs', 'workers.mjs']) cpSync(join('scripts/batchBuild', name), join(root, 'scripts/batchBuild', name));
  const builder = readFileSync('scripts/batchBuild/build.mjs', 'utf8');
  file('scripts/batchBuild/build.mjs', `import { appendFileSync, readdirSync } from 'node:fs';
if (process.argv[1]?.endsWith('build.mjs')) process.on('exit', () => {
  appendFileSync('node_modules/builds.log', readdirSync(process.argv[2] + '/running').filter(pid => Number(pid) !== process.pid).length + '\\n');
});
${builder}`);
  // Copies, because a linked package is refused. What these two need themselves is found in the folders above.
  for (const name of ['vite', 'vite-node']) cpSync(`node_modules/${name}`, join(root, 'node_modules', name), { recursive: true });
  for (const name of ['package-lock.json', 'node_modules/.package-lock.json']) file(name, '{}');
  file('.gitignore', 'node_modules\n.env\n');
  file('tsconfig.json', '{}');
  file('vite.config.mjs', config(''));
  file('package.json', '{ "type": "module", "version": "1.0.0" }');
  for (const name of ['batchPhotoWorker', 'releaseQualifyWorker', 'sharedObjectModel', 'editorRuntime']) file(`scripts/catalogue/${name}.ts`, 'export {};');
  file('scripts/catalogue/word.ts', "export const word = 'one';");
  // The run starts its worker the way the real pools do and prints what the worker says about itself.
  file('scripts/catalogue/methodWorker.ts', `import { readFileSync } from 'node:fs';
import { word } from '@/said';
import { builtEditorPage } from '../batchBuild/built';
import { foundBuild } from '../batchBuild/foundBuild';
process.send?.({ word: typeof __SAID__ === 'string' ? __SAID__ : word, built: foundBuild !== null, page: builtEditorPage() !== null, dev: import.meta.env.DEV,
  args: process.argv.slice(2), beside: readFileSync(new URL('./beside.txt', import.meta.url), 'utf8') });`);
  file('scripts/catalogue/beside.txt', 'beside the source');
  file('scripts/catalogue/releaseCli.ts', `import { fork } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { workerProgram } from '../batchBuild/built';
const start = () => workerProgram(resolve(import.meta.dirname, process.env.WORKER ?? 'methodWorker.ts'));
const [program, ...args] = start();
// A later stage of the same run asks again.
if (process.env.LATER_STAGE) { const now = performance.now.bind(performance); performance.now = () => now() + 60_000; start(); }
// As when the file was written after the run began: the worker reads it itself.
delete process.env.FROM_ENV_FILE;
if (process.env.DELETE_BUILD) rmSync(args[0] ?? '', { recursive: true });
fork(program, [...args, '--method-worker']).once('message', worker => { console.log(JSON.stringify(worker)); });`);
  file('src/said/index.ts', "export { word } from '../../scripts/catalogue/word';");
  git('init', '-q');
  commit();
});
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

it('runs built files only while they match the source, and says when it builds or cannot', () => {
  const saying = (word: string, built = true) => JSON.stringify({ word, built, page: built, dev: true, args: ['--method-worker'], beside: 'beside the source' });
  const first = run();
  expect(first, first.err).toMatchObject({ status: 0, out: saying('one') });
  expect(first.err).toContain('Batch files built from this commit');
  expect(run()).toEqual({ status: 0, out: saying('one'), err: '' });
  expect(builds()).toHaveLength(1);

  file('scripts/catalogue/word.ts', "export const word = 'two';");
  // An edit that is not committed never uses a build, neither the earlier one nor one of its own.
  const uncommitted = run();
  expect(uncommitted.out).toBe(saying('two', false));
  expect(uncommitted.err).toBe('Built batch files are used only for a clean checkout (scripts/catalogue/word.ts is not committed). This run reads the source instead, which starts slower.');
  expect(builds()).toHaveLength(1);
  commit();
  const edited = run();
  expect(edited.out).toBe(saying('two'));
  expect(edited.err).toContain('Batch files built');

  // `src/said.ts` wins over `src/said/index.ts`, though nothing the build read has changed.
  file('src/said.ts', "export const word = 'beside the folder';");
  expect(run().out).toBe(saying('beside the folder', false));
  commit();
  const beside = run();
  expect(beside.out).toBe(saying('beside the folder'));
  expect(beside.err).toContain('Batch files built');

  // A define of the Vite settings reaches the built worker as it reaches the source.
  // Neither the variable nor the data file is named in a way a reader of the settings' text would find.
  file('said.json', '"from the settings"');
  file('vite.config.mjs', config('define: { __SAID__: JSON.stringify(SAID) },', "import { readFileSync } from 'node:fs'; const { SAID = JSON.parse(readFileSync('said.json', 'utf8')) } = process.env; "));
  commit();
  expect(run().out).toBe(saying('from the settings'));
  file('said.json', '"from a data file"');
  commit();
  expect(run().out).toBe(saying('from a data file'));
  expect(run({ SAID: 'from the environment' }).out).toBe(saying('from the environment'));
  file('vite.config.mjs', config(''));
  rmSync(join(root, 'src/said.ts'));
  commit();

  // Every build was marked by the run that asked for it while it was being made, and no mark outlives its run.
  expect(new Set(buildLog())).toEqual(new Set(['1']));
  expect(builds().flatMap(name => readdirSync(join(root, CACHE, name, 'running')).filter(pid => alive(Number(pid))))).toEqual([]);

  // The builder does not know this glob, so there is no build to run: the source answers, never the earlier build.
  file('scripts/catalogue/word.ts', "export const word = 'three'; export const all = () => import.meta.glob('./*.txt');");
  commit();
  const [folders, started] = [builds(), buildLog().length];
  const refused = run({ LATER_STAGE: '1' });
  expect(refused.out).toBe(saying('three', false));
  expect(refused.err).toMatch(/could not be built \(.*scripts\/catalogue\/word\.ts/);
  // The failed build is tried once a run and leaves nothing behind.
  expect(buildLog()).toHaveLength(started + 1);
  expect(builds().sort()).toEqual(folders.sort());

  // A committed link, and a compiler setting kept in another file, are not followed either.
  file('scripts/catalogue/word.ts', "export const word = 'four';");
  symlinkSync('word.ts', join(root, 'scripts/catalogue/linked.ts'));
  commit();
  const linked = run();
  expect(linked.out).toBe(saying('four', false));
  expect(linked.err).toMatch(/could not be built \(scripts\/catalogue\/linked\.ts is a symbolic link\)/);
  rmSync(join(root, 'scripts/catalogue/linked.ts'));
  file('tsconfig.json', '{ "extends": "./tsconfig.base.json" }');
  file('tsconfig.base.json', '{}');
  commit();
  const extended = run();
  expect(extended.out).toBe(saying('four', false));
  expect(extended.err).toMatch(/could not be built \(tsconfig\.json takes settings from another file\)/);
  file('tsconfig.json', '{}');
  commit();
}, 180_000);

it('takes the file the source route takes when one name has several', () => {
  // Every name begins with one file. The neighbours come later, so a build that is not made again answers with the old file.
  file('scripts/catalogue/word.ts', "export const word = 'one';");
  const names = ['mts', 'mjs', 'js', 'jsx', 'tsx', 'json', 'bare'].flatMap(ending => [`${ending}_beside_ts`, `ts_beside_${ending}`]);
  const ended = (name: string, ending: string) => `src/names/${name}${ending === 'bare' ? '' : `.${ending}`}`;
  const say = (path: string) => file(path, path.endsWith('.json') ? JSON.stringify({ from: path }) : `export const from = '${path}';`);
  const parts = (name: string) => name.split('_beside_') as [string, string];
  for (const name of names) say(ended(name, parts(name)[1]));
  say('src/names/late.ts');
  file('scripts/catalogue/batchPhotoWorker.ts', `${names.map((name, index) => `import * as n${index} from '@/names/${name}';`).join('\n')}
import { foundBuild } from '../batchBuild/foundBuild';
// A name made while running is not in the build: it is asked of the source route then.
const late = 'late';
process.send?.({ built: foundBuild !== null, from: [${names.map((_name, index) => `n${index}.from`).join(', ')}],
  env: process.env.FROM_ENV_FILE, late: (await import(/* @vite-ignore */ '@/names/' + late)).from, where: new Error('here').stack?.split('\\n')[1] });`);
  const compare = () => {
    commit();
    const [built, source] = [run({ WORKER: 'batchPhotoWorker.ts' }), run({ WORKER: 'batchPhotoWorker.ts', GIMPSHOP_BATCH_BUILD: 'off' })];
    const [ours, theirs] = [JSON.parse(built.out || '{}'), JSON.parse(source.out || '{}')];
    expect(ours, built.err).toEqual({ ...theirs, built: true });
    expect(theirs.built).toBe(false);
    return ours.from as string[];
  };
  expect(compare()).toEqual(names.map(name => ended(name, parts(name)[1])));
  for (const name of names) say(ended(name, parts(name)[0]));
  file('.env', 'FROM_ENV_FILE=yes');
  const from = compare();
  // Vite's order, written out once so that this test cannot pass on two routes that both took the old file.
  const order = ['bare', 'mjs', 'js', 'mts', 'ts', 'jsx', 'tsx', 'json'];
  expect(from).toEqual(names.map(name => ended(name, parts(name).sort((a, b) => order.indexOf(a) - order.indexOf(b))[0]!)));
}, 180_000);

it('does without built files, in one line and without failing, when the cache gives any trouble', () => {
  const line = /^[^\n]+This run reads the source instead, which starts slower\.$/;
  const cache = join(root, CACHE);
  const answered = (result: ReturnType<typeof run>, built: boolean) => expect(JSON.parse(result.out || '{}'), result.err).toMatchObject({ built });
  file('scripts/catalogue/word.ts', "export const word = 'five';");
  commit();
  answered(run(), true);
  // A record that says nothing is not a build that matches.
  for (const name of builds()) file(`${CACHE}/${name}/manifest.json`, '{ "schema": "gimpshop-batch-build-v4" }');
  const damaged = run();
  answered(damaged, true);
  expect(damaged.err).toContain('Batch files built');

  // The run deletes the build its worker is about to start from.
  const gone = run({ DELETE_BUILD: '1' });
  answered(gone, false);
  expect(gone.err).toMatch(/^The built batch files are gone/);
  expect(gone.err).toMatch(line);

  chmodSync(cache, 0);
  try {
    const unreadable = run();
    answered(unreadable, false);
    expect(unreadable.err).toMatch(line);
  } finally { chmodSync(cache, 0o755); }
  renameSync(cache, `${cache}-aside`);
  file(CACHE, 'a file where the folder should be');
  const replaced = run();
  answered(replaced, false);
  expect(replaced.err).toMatch(line);
}, 180_000);
