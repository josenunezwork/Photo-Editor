// Shows that a refactor of batch release changed nothing: the same rows, words and exit codes, and byte-equal pictures.
//   npx vite-node scripts/catalogue/proof/releaseSame.ts --before CHECKOUT --after CHECKOUT --work DIR
//     [--photos DIR]... [--sample N] [--parts calls,made,photos,runner] [--jobs N]
// `--before` is a clean checkout of the old code, `--after` the changed one; both may be the same. `--work` is a folder
// outside both, new or from an earlier run with the same `--before`, whose results are then used again.
//   calls   every call the release tests make to the functions that build a report, made again on the new code; it
//           reaches the paid and second outlines, which a run without a provider cannot
//   made    `catalogue:release` over generated photos: first run, resume, changed photos, refusals, recursive, every free option
//   photos  the same over each `--photos` folder (at most N of its photos, spread evenly), then resumed
//   runner  the 270 generated cases of scripts/bench/replaySame, review and Keep (only when named: about 15 minutes a side)
// Not reached: a shop's logo that is replaced or kept, and a shadow that is added. A change there needs its own cases.
// Sends nothing and passes no provider key on. Exit 0: EQUAL. 1: DIFFERENT. 2: it could not tell.
import { execFileSync, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drawScene, saveJpeg } from '../../laneCheck/photoScenes.mjs';
import { refuseHeldOutPath } from '../batchJournal';
import { isCatalogueSourceFileName } from '../catalogueFolderInput';
import { hash } from '../identity';
import { compareTrees, textDifference, withoutPlaces, type Places } from './releaseSameCompare';

const HERE = dirname(fileURLToPath(import.meta.url));
const PARTS = ['calls', 'made', 'photos', 'runner'] as const;
type Part = typeof PARTS[number];
interface Side { readonly name: 'before' | 'after'; readonly checkout: string; readonly root: string }
interface Finished { readonly code: number | null; readonly stdout: string; readonly stderr: string }
/** One command. Its exit code must be `code` on the old side, so that two equal crashes never count as equal. */
interface Step { readonly name: string; readonly args: readonly string[]; readonly code: number; readonly first?: () => Promise<void> }

const values = new Map<string, string[]>();
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]!, value = process.argv[i + 1];
  if (!['--before', '--after', '--work', '--photos', '--sample', '--parts', '--jobs'].includes(key) || !value) throw new Error('Unknown argument or no value: ' + key);
  values.set(key, [...values.get(key) ?? [], value]);
}
const one = (key: string) => values.get(key)?.at(-1);
const whole = (key: string, otherwise: number) => {
  const value = Number(one(key) ?? otherwise);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(key + ' must be a positive integer.');
  return value;
};
if (!one('--before') || !one('--after') || !one('--work')) throw new Error('--before, --after and --work are required.');
const jobs = whole('--jobs', 1), sample = values.has('--sample') ? whole('--sample', 1) : Infinity;
const folders = await Promise.all((values.get('--photos') ?? []).map(path => realpath(refuseHeldOutPath(resolve(path)))));
folders.forEach(refuseHeldOutPath);
if (new Set(folders.map(path => basename(path))).size !== folders.length) throw new Error('Two --photos folders have the same name.');
const parts = (one('--parts')?.split(',') ?? ['calls', 'made', ...(folders.length ? ['photos'] : [])]) as Part[];
if (parts.some(part => !PARTS.includes(part))) throw new Error('--parts takes ' + PARTS.join(', ') + '.');
await mkdir(refuseHeldOutPath(resolve(one('--work')!)), { recursive: true });
const work = await realpath(one('--work')!);
const side = async (name: Side['name']): Promise<Side> => ({ name, checkout: await realpath(one('--' + name)!), root: join(work, name) });
const before = await side('before'), after = await side('after');
for (const { checkout } of [before, after]) if (work === checkout || checkout.startsWith(work + '/')) throw new Error('--work may not hold a checkout.');

const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/API_?KEY|TOKEN|SECRET|CREDENTIAL/iu.test(name)));
function run(cwd: string, command: string, args: readonly string[], env: Record<string, string> = {}): Promise<Finished> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd, env: { ...environment, NO_COLOR: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.on('error', fail);
    child.on('close', code => done({ code, stdout, stderr }));
  });
}
const viteNode = (at: Side, args: readonly string[]) => run(at.checkout, process.execPath, [join(at.checkout, 'node_modules/vite-node/vite-node.mjs'), ...args]);

const input = join(work, 'in'), made = join(input, 'made'), tree = join(input, 'tree'), changing = join(input, 'changing');
async function madePhotos() {
  const draw = async (folder: string, name: string, scene: string, backdrop: 'white' | 'cream' | 'grey', scale: number, changed?: string) => {
    await mkdir(folder, { recursive: true });
    saveJpeg(join(folder, name), drawScene(scene, backdrop, scale, changed));
  };
  await draw(made, 'case.jpg', 'grey metal', 'white', 2);
  await draw(made, 'feet.jpg', 'white on black feet', 'grey', 2);
  await draw(made, 'small.jpg', 'floor shadow', 'white', 0.8);
  await draw(made, 'tiny.jpg', 'floor shadow', 'grey', 0.3);
  // These four are held, for four reasons, with a draft from Prepare or from Method.
  await draw(made, 'cables.jpg', 'cables', 'cream', 1.2);
  await draw(made, 'edge.jpg', 'brushed edge', 'white', 1.2);
  await draw(made, 'hair.jpg', 'loose hair', 'cream', 1.2);
  await draw(made, 'parts.jpg', 'pale parts', 'grey', 1.2);
  await writeFile(join(made, 'broken.jpg'), 'not a jpeg');
  await writeFile(join(made, 'notes.txt'), 'not a photo');
  await draw(tree, 'top.jpg', 'floor shadow', 'white', 2);
  await draw(join(tree, 'one'), 'case.jpg', 'grey metal', 'cream', 2);
  await draw(join(tree, 'one', 'deep'), 'small.jpg', 'handle gap', 'white', 0.8);
  await draw(join(input, 'versions'), 'first.jpg', 'floor shadow', 'white', 2);
  await draw(join(input, 'versions'), 'second.jpg', 'floor shadow', 'white', 2, 'mirror');
}
/** The folder whose photos change between two runs. Both sides use the same path, one after the other. */
const change = (names: Readonly<Record<string, string>>) => async () => {
  await rm(changing, { recursive: true, force: true });
  await mkdir(changing, { recursive: true });
  for (const [name, from] of Object.entries(names)) await copyFile(join(input, from), join(changing, name));
};
function madeSteps(out: (name: string) => string): Step[][] {
  const work1 = ['--concurrency', '1', '--jobs', '1'], release = (from: string, to: string, ...more: string[]) => ['--in', from, '--out', out(to), ...work1, ...more];
  return [[
    { name: 'help', args: ['--help'], code: 0 },
    { name: 'plan', args: release(made, 'flat', '--dry-run'), code: 0 },
    { name: 'flat', args: release(made, 'flat'), code: 2 },
    { name: 'flat-plan-again', args: release(made, 'flat', '--dry-run'), code: 0 },
    { name: 'flat-again', args: release(made, 'flat'), code: 2 },
    { name: 'flat-other-size-rule', args: release(made, 'flat', '--no-smaller'), code: 1 },
    { name: 'flat-other-baseline', args: release(made, 'flat', '--baseline', '0.9'), code: 1 },
    { name: 'flat-as-tree', args: release(made, 'flat', '--recursive'), code: 1 },
    { name: 'wrong-option', args: ['--in', made, '--spend-cap', '1'], code: 1 },
  ], [
    { name: 'tree-plan', args: release(tree, 'tree', '--recursive', '--dry-run'), code: 0 },
    { name: 'tree', args: release(tree, 'tree', '--recursive'), code: 0 },
    { name: 'tree-again', args: release(tree, 'tree', '--recursive'), code: 0 },
    { name: 'changing', args: release(changing, 'changing'), code: 0, first: change({ 'a.jpg': 'versions/first.jpg', 'b.jpg': 'made/case.jpg' }) },
    { name: 'changing-again', args: release(changing, 'changing'), code: 0, first: change({ 'a.jpg': 'versions/second.jpg', 'c.jpg': 'made/feet.jpg' }) },
    { name: 'no-smaller', args: release(made, 'no-smaller', '--no-smaller'), code: 2 },
    { name: 'baseline', args: release(made, 'baseline', '--baseline', '0.9'), code: 2 },
  ]];
}
const photoIn = (folder: string) => join(input, 'photos-' + basename(folder));
async function stagePhotos(folder: string) {
  const names = (await readdir(folder)).filter(isCatalogueSourceFileName).sort(), count = Math.min(sample, names.length);
  if (!count) throw new Error('No photos in ' + folder);
  await mkdir(photoIn(folder), { recursive: true });
  for (let i = 0; i < count; i++) {
    const name = names[Math.floor(i * names.length / count)]!;
    await copyFile(join(folder, name), join(photoIn(folder), name), constants.COPYFILE_FICLONE);
  }
}
const photoSteps = (out: (name: string) => string): Step[][] => [folders.flatMap(folder => ['', '-again'].map(again => ({
  name: basename(folder) + again, code: -1, args: ['--in', photoIn(folder), '--out', out('photos-' + basename(folder)), '--concurrency', String(jobs), '--jobs', String(jobs)] })))];

async function releases(at: Side, chains: readonly (readonly Step[])[], say: (line: string) => void) {
  await Promise.all(chains.map(async steps => {
    for (const { name, args, code, first } of steps) {
      await first?.();
      const started = performance.now(), result = await viteNode(at, ['scripts/catalogue/releaseCli.ts', ...args]);
      if (at.name === 'before' && !(code === -1 ? [0, 2] : [code]).includes(result.code ?? -2)) {
        throw new Error(`${name} on the old code ended with exit ${result.code}, so it proves nothing:\n${result.stderr.slice(-1500)}`);
      }
      await writeFile(join(at.root, 'said', name + '.json'), JSON.stringify(result));
      say(`${at.name} ${name}: exit ${result.code}, ${((performance.now() - started) / 1000).toFixed(0)} s`);
    }
  }));
}

/** Runs the old release tests with the pure functions wrapped (`releaseSameRecorder.ts`). */
async function recordCalls() {
  const files = execFileSync('git', ['grep', '-lE', String.raw`(from|import\() ?'\.{1,2}/release'`, '--', 'scripts/catalogue/*.test.ts'], { cwd: before.checkout, encoding: 'utf8' })
    .split('\n').filter(name => name && !/\.(?:heavy|process)\.test\.ts$/u.test(name));
  const own = join(before.checkout, '.tmp', `release-same-${process.pid}`), config = join(own, 'vitest.config.ts'), calls = join(before.root, 'calls.jsonl');
  await rm(calls, { force: true });
  await mkdir(own, { recursive: true });
  try {
    await writeFile(config, `import base from '../../vitest.config';
import { withRecording } from ${JSON.stringify(join(HERE, 'releaseSameRecorder.ts'))};
const root = ${JSON.stringify(before.checkout + '/')};
export default { ...base, plugins: [...(base.plugins ?? []), { name: 'record-release-calls', enforce: 'pre', transform(code, id) {
  const file = id.split('?')[0];
  if (!file.startsWith(root + 'scripts/catalogue/') || !file.endsWith('.ts') || file.endsWith('.test.ts')) return null;
  const wrapped = withRecording(code, file.slice(root.length), ${JSON.stringify(join(HERE, 'releaseSameRecorder.ts'))});
  return wrapped === null ? null : { code: wrapped, map: null };
} }] };\n`);
    const tests = await run(before.checkout, process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--root', before.checkout, '--config', config, '--maxWorkers=2', ...files],
      { RELEASE_SAME_CALLS: calls });
    if (tests.code !== 0) throw new Error('The release tests fail on the old code while they are recorded:\n' + (tests.stdout + tests.stderr).slice(-2500));
  } finally { await rm(own, { recursive: true, force: true }); }
}

const started = performance.now(), differences: string[] = [], counted: string[] = [];
const seconds = () => `${((performance.now() - started) / 1000).toFixed(0)} s`;
const say = (line: string) => console.error(`[${seconds()}] ${line}`);
const commit = (at: Side) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: at.checkout, encoding: 'utf8' }).trim();
if (execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: before.checkout, encoding: 'utf8' })) throw new Error('--before has uncommitted changes, so nothing says which code it is.');

const tool = hash((await Promise.all(['releaseSame.ts', 'releaseSameRecorder.ts'].map(name => readFile(join(HERE, name), 'utf8')))).join('\n'));
const ofPart: Record<Part, unknown> = { calls: 0, made: 0, runner: 0, photos: { folders, sample: String(sample), jobs } };
const stamp = (part: Part) => JSON.stringify({ commit: commit(before), tool, node: process.version, part: ofPart[part] });
const stampFile = (part: Part) => join(work, `before-${part}.json`);

async function partOn(part: Part, at: Side) {
  await mkdir(join(at.root, 'said'), { recursive: true });
  const out = (name: string) => join(at.root, name);
  if (part === 'made') await releases(at, madeSteps(out), say);
  else if (part === 'photos') await releases(at, photoSteps(out), say);
  else if (part === 'runner') {
    const result = await viteNode(at, ['scripts/bench/replaySame/measure.ts', '--worker', '--out', join(at.root, 'runner.json')]);
    if (result.code !== 0) throw new Error(`The runner cases failed on ${at.name}:\n${result.stderr.slice(-1500)}`);
  } else if (at.name === 'before') await recordCalls();
  else {
    // Vite reads no source file from outside the checkout it runs in.
    const own = join(at.checkout, '.tmp', `release-same-${process.pid}`);
    await mkdir(own, { recursive: true });
    try {
      for (const name of ['releaseSameReplay.ts', 'releaseSameRecorder.ts']) await copyFile(join(HERE, name), join(own, name));
      const result = await viteNode(at, [join(own, 'releaseSameReplay.ts'), join(before.root, 'calls.jsonl'), join(at.root, 'calls.json'), before.checkout]);
      if (result.code !== 0) throw new Error('The recorded calls could not be made again:\n' + result.stderr.slice(-1500));
    } finally { await rm(own, { recursive: true, force: true }); }
  }
}
const outputs = (part: Part) => part === 'made' ? ['flat', 'tree', 'changing', 'no-smaller', 'baseline'] : part === 'photos' ? folders.map(folder => 'photos-' + basename(folder)) : [];
const said = (part: Part) => (part === 'made' ? madeSteps(String) : part === 'photos' ? photoSteps(String) : []).flat().map(step => step.name);
async function clear(part: Part, at: Side) {
  for (const name of [...outputs(part), ...said(part).map(step => `said/${step}.json`), ...(part === 'runner' ? ['runner.json'] : part === 'calls' ? ['calls.json'] : [])]) await rm(join(at.root, name), { recursive: true, force: true });
}
/** Two workers finish photos in another order each time. */
const inAnyOrder = (text: string) => text.replace(/\[\d+\/(\d+)\]/gu, '[$1]').split('\n').sort().join('\n');
const placesOf = (at: Side): Places => [[at.root, '<out>'], [at.checkout, '<checkout>']];
async function comparePart(part: Part) {
  const places = { before: placesOf(before), after: placesOf(after) };
  if (part === 'calls') {
    const { counts, differences: found } = JSON.parse(await readFile(join(after.root, 'calls.json'), 'utf8')) as { counts: Record<string, number>; differences: string[] };
    if (!counts.combineReleaseReport && !counts.releaseReport) throw new Error('No call that builds a report was recorded, so this proves nothing.');
    differences.push(...found.map(line => 'calls: ' + line));
    counted.push(`${Object.values(counts).reduce((sum, count) => sum + count, 0)} recorded calls`);
  } else if (part === 'runner') {
    const [a, b] = await Promise.all([before, after].map(at => readFile(join(at.root, 'runner.json'), 'utf8')));
    const found = textDifference('runner.json', a!, b!);
    if (found) differences.push('runner: ' + found);
    counted.push(`${(JSON.parse(a!) as unknown[]).length} runner cases`);
  } else {
    let files = 0, pictures = 0;
    for (const name of said(part)) {
      const [a, b] = await Promise.all([before, after].map(async at => JSON.parse(await readFile(join(at.root, 'said', name + '.json'), 'utf8')) as Finished));
      if (a!.code !== b!.code) differences.push(`${name}: exit ${a!.code}  ->  ${b!.code}`);
      for (const stream of ['stdout', 'stderr'] as const) {
        const words = (text: string, where: Places) => stream === 'stderr' && part === 'photos' && jobs > 1 ? inAnyOrder(withoutPlaces(text, where)) : withoutPlaces(text, where);
        const found = textDifference(name, words(a![stream], places.before), words(b![stream], places.after));
        if (found) differences.push(`${name} ${stream}: ${found}`);
      }
    }
    for (const name of outputs(part)) {
      const found = await compareTrees(join(before.root, name), join(after.root, name), places);
      files += found.files; pictures += found.pictures;
      differences.push(...found.differences.map(line => `${name}/${line}`));
    }
    if (!pictures) throw new Error(`No picture was made in ${part}, so this proves nothing.`);
    counted.push(`${said(part).length} runs of ${part} with ${files} files, ${pictures} of them pictures`);
  }
}

try {
  if (parts.includes('made')) { await rm(made, { recursive: true, force: true }); await rm(tree, { recursive: true, force: true }); await madePhotos(); }
  if (parts.includes('photos')) for (const folder of folders) { await rm(photoIn(folder), { recursive: true, force: true }); await stagePhotos(folder); }
  for (const part of parts) {
    if (await readFile(stampFile(part), 'utf8').catch(() => '') === stamp(part)) say(`${part}: the old results are used again.`);
    else {
      await rm(stampFile(part), { force: true });
      await clear(part, before);
      await partOn(part, before);
      await writeFile(stampFile(part), stamp(part));
    }
    await clear(part, after);
    await partOn(part, after);
    await comparePart(part);
    say(`${part}: compared.`);
  }
  await writeFile(join(work, 'differences.txt'), differences.join('\n') + '\n');
  for (const line of differences.slice(0, 20)) console.log(line);
  if (differences.length > 20) console.log(`... all of them are in ${join(work, 'differences.txt')}`);
  console.log(`${differences.length ? `DIFFERENT: ${differences.length} difference(s)` : 'EQUAL'}: ${counted.join('; ')} (${seconds()}).`);
  process.exitCode = differences.length ? 1 : 0;
} catch (error) {
  console.error('Could not tell: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 2;
}
