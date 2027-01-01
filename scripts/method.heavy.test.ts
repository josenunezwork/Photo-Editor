import { execFile, spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';

const exec = promisify(execFile);

const CLI_PROCESS_TIMEOUT_MS = 120_000;
const roots: string[] = [];
afterAll(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'method-cli-'));
  roots.push(root);
  const input = join(root, 'in');
  const out = join(root, 'out');
  const method = join(root, 'studio.look.json');
  const settings = join(root, 'engine.json');
  await mkdir(join(input, 'product'), { recursive: true });
  await writeFile(method, JSON.stringify(await localMethodFixture()));
  await writeFile(settings, '{}\n');
  const photo = localMethodPixels();
  const png = encodeRgba8Png({ ...photo, data: photo.rgba });
  await writeFile(join(input, 'product', 'good.png'), png);
  const broken = png.slice();
  broken[broken.length - 1] = broken[broken.length - 1]! ^ 1;
  await writeFile(join(input, 'broken.png'), broken);
  const run = (...flags: string[]) => cli(['run', '--method', method, '--in', input, '--out', out, ...flags], settings);
  const interrupted = (due: (said: string) => boolean | Promise<boolean>, ...flags: string[]) => new Promise<{ ended: number | string | null; stdout: string; stderr: string }>((done, failed) => {
    const child = spawn(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', 'run', '--method', method, '--in', input, '--out', out, ...flags], {
      env: { ...process.env, GIMPSHOP_ENGINE_SETTINGS: settings, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '', pressed = false;
    const look = async () => {
      if (pressed || !await due(stderr) || pressed) return;
      pressed = true;
      process.kill(-child.pid!, 'SIGINT');
    };
    const looking = setInterval(() => { void look(); }, 10);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; void look(); });
    child.on('error', failed);
    child.on('close', (code, signal) => { clearInterval(looking); done({ ended: code ?? signal, stdout, stderr }); });
  });
  return { input, method, out, run, interrupted };
}

async function cli(args: string[], settings?: string) {
  try {
    const result = await exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', ...args], {
      env: { ...process.env, GIMPSHOP_ENGINE_SETTINGS: settings, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' },
    });
    return { ...result, code: 0 };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    if (typeof failure.code !== 'number' || failure.stdout === undefined || failure.stderr === undefined) throw error;
    return { code: failure.code, stdout: failure.stdout, stderr: failure.stderr };
  }
}

it.concurrent('reports a recursive dry-run without decoding photos, starting work, or creating the output directory', async () => {
  const { out, run } = await setup();
  const [result, invalid] = await Promise.all([run('--dry-run'), run('--dry-run', '--parameters', '{"margin":5}')]);
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    type: 'dry-run', count: 2, planned: 2, written: 0, needsCheck: 0, providerRequests: 0, providerSpend: 0,
    photos: [
      { source: 'broken.png', status: 'planned', reason: null, outputPath: null },
      { source: 'product/good.png', status: 'planned', reason: null, outputPath: null },
    ],
  });
  await expect(access(out)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(invalid).toMatchObject({ code: 1, stdout: '' });
  expect(invalid.stderr).toContain('parameter-out-of-range');
  await expect(access(out)).rejects.toMatchObject({ code: 'ENOENT' });
}, CLI_PROCESS_TIMEOUT_MS);

it.concurrent('writes a single JSON summary with verified output paths on partial failure', async () => {
  const { out, run } = await setup();
  const result = await run('--json', '--jobs', '1');
  expect(result.code, result.stderr).toBe(2);
  expect(result.stderr).toMatch(/needs-check.*broken\.png/);
  const summary = JSON.parse(result.stdout);
  expect(summary).toMatchObject({
    type: 'summary', count: 2, written: 1, needsCheck: 1, resumed: 0, providerRequests: 0, providerSpend: 0,
    photos: [
      { source: 'broken.png', status: 'needs-check', reason: expect.stringMatching(/decode-failed/), outputPath: null },
      { source: 'product/good.png', status: 'written', reason: null, outputPath: 'product/0001-good.png-result.png' },
    ],
  });
  await expect(access(join(out, summary.photos[1].outputPath))).resolves.toBeUndefined();
}, CLI_PROCESS_TIMEOUT_MS);

it.concurrent('runs only the two named photos and reads a JSON source list for dry runs', async () => {
  const { input, run } = await setup();
  const second = 'product/other.png';
  await writeFile(join(input, second), await readFile(join(input, 'product/good.png')));
  const list = join(input, 'sources.json');
  const sources = [second, 'product/good.png'];
  await writeFile(list, JSON.stringify(sources));
  const plan = await run('--dry-run', '--sources', '@' + list);
  const result = await run('--json', '--jobs', '1', '--sources', sources.join(','));
  expect(plan.code, plan.stderr).toBe(0);
  expect(JSON.parse(plan.stdout).photos.map((photo: { source: string }) => photo.source)).toEqual(sources);
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ count: 2, written: 2, photos: sources.map(source => ({ source })) });
}, CLI_PROCESS_TIMEOUT_MS);

it.concurrent.each([
  [['--sources', '../outside.png'], /Invalid method source path/],
  [['--sources', 'broken.png,broken.png'], /Invalid method source set/],
  [['--sources', 'broken.png', '--layer-program'], /--sources cannot be combined with --layer-program/],
])('refuses unsafe or incompatible source arguments %j', async (flags, message) => {
  const { out, run } = await setup();
  const result = await run('--dry-run', ...flags);
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(message);
  await expect(access(out)).rejects.toMatchObject({ code: 'ENOENT' });
}, CLI_PROCESS_TIMEOUT_MS);

async function tenPhotos() {
  const fixture = await setup();
  const bytes = await readFile(join(fixture.input, 'product', 'good.png'));
  for (let i = 0; i < 8; i++) await writeFile(join(fixture.input, 'product', `${i}.png`), bytes);
  return fixture;
}

it.concurrent.each([
  { when: 'after a photo', flags: [] },
  { when: 'after a photo', flags: ['--fresh'] },
  { when: 'before the first photo', flags: ['--fresh'] },
])('Ctrl+C $when finishes the photos in hand, and the command it names goes on with the rest: $flags', async ({ when, flags }) => {
  const { out, run, interrupted } = await tenPhotos();
  if (flags.length) await run('--json', '--jobs', '1');
  const stopped = await interrupted(when === 'after a photo' ? said => said.includes('[1/10]')
    : () => access(join(out, '.batch-locks')).then(() => true, () => false), '--json', '--jobs', '1', ...flags);
  expect(stopped.ended, stopped.stderr).toBe('SIGINT');
  const again = /Run (?:the same command again|it again without (--\S+)) to go on/.exec(stopped.stderr);
  expect(again, stopped.stderr).not.toBeNull();
  const continued = await run('--json', '--jobs', '1', ...flags.filter(flag => flag !== again![1]));
  const done = stopped.stderr.match(/^\[\d+\/10\]/gm)?.length ?? 0;
  expect(done).toBeLessThan(10);
  expect(JSON.parse(continued.stdout)).toMatchObject({ count: 10, written: 9, thisRun: { alreadyDone: done } });
}, CLI_PROCESS_TIMEOUT_MS);

it.concurrent('Ctrl+C while the last photo is being made still ends the run with its reports, and the command by the signal', async () => {
  const { out, interrupted } = await tenPhotos();
  const last = await interrupted(said => said.includes('[9/10]'), '--json', '--jobs', '1');
  expect(last.ended, last.stderr).toBe('SIGINT');
  expect(JSON.parse(last.stdout)).toMatchObject({ count: 10, written: 9 });
  await expect(access(join(out, 'needs-check.html'))).resolves.toBeUndefined();
}, CLI_PROCESS_TIMEOUT_MS);

async function smallPhoto() {
  const made = await setup(), { input, method } = made;
  await rm(join(input, 'broken.png'));
  const small = { width: 200, height: 160, data: new Uint8Array(200 * 160 * 4) };
  for (let y = 50; y < 100; y++) for (let x = 70; x < 120; x++) small.data.set([80, 100, 120, 255], (y * 200 + x) * 4);
  await writeFile(join(input, 'product', 'good.png'), encodeRgba8Png(small));
  const look = await localMethodFixture();
  await writeFile(method, JSON.stringify({ ...look, artifact: { ...look.artifact, targetProfile: { ...look.artifact.targetProfile, width: 160, height: 160 } } }));
  return made;
}

it.concurrent.each([
  '--allow-smaller',
  '--baseline 0.9',
  '--baseline 0.9 --small-photos larger',
  '--small-photos ask --resume',
  '--small-photos ask --fresh',
])('the last line of a run with %s names a change that the same command takes, and it finishes the small photo', async flags => {
  const { run } = await smallPhoto();
  const held = await run('--jobs', '1', ...flags.split(' '));
  expect(held.code, held.stderr).toBe(2);
  const [, replaced = '', added] = /(?:Add|Replace (--.+?) with) (--small-photos .+?) to finish/.exec(held.stderr.trimEnd().split('\n').at(-1)!)!;
  expect(flags).toContain(replaced);
  const finished = await run('--json', '--jobs', '1', ...`${flags.replace(replaced, '')} ${added}`.trim().split(/ +/));
  expect(finished.code, finished.stderr).toBe(0);
  expect(JSON.parse(finished.stdout)).toMatchObject({ written: 1, photos: [{ outputWidth: 160, outputHeight: 160 }] });
}, CLI_PROCESS_TIMEOUT_MS);

it.concurrent('finishes a small photo that nobody answers for and says how large it stands, but not in a folder that was begun the old way', async () => {
  const { out, run } = await smallPhoto();
  const made = await run('--json', '--jobs', '1');
  expect(made.code, made.stderr).toBe(2);
  expect(JSON.parse(made.stdout)).toMatchObject({ written: 0, needsCheck: 1, verdicts: { pass: 0, look: 1, held: 0 }, standsSmaller: { count: 1 },
    photos: [{ verdict: 'look', outputPath: expect.stringMatching(/^needs-check\//), standsSmaller: { scale: expect.closeTo(1.5, 1), asked: expect.closeTo(0.8, 2) } }] });
  expect(made.stderr.trimEnd().split('\n').at(-1)).toMatch(/^1 small photo finished, but it stands smaller: the product fills 4\d% of the frame\. It was enlarged more than the Look allows/);
  const line = JSON.parse((await readFile(join(out, 'run-v1', 'photos.ndjson'), 'utf8')).trim().split('\n').at(-1)!);
  expect(line).toMatchObject({ verdict: 'look', code: 'stands-smaller', outputs: [{ role: 'picture' }, { role: 'project' }] });

  const old = await run('--json', '--jobs', '1', '--small-photos', 'ask', '--resume');
  expect(JSON.parse(old.stdout)).toMatchObject({ verdicts: { look: 0, held: 1 } });
  const again = await run('--json', '--jobs', '1');
  expect(JSON.parse(again.stdout)).toMatchObject({ verdicts: { look: 0, held: 1 }, resumed: 1 });
}, CLI_PROCESS_TIMEOUT_MS);

it.concurrent('audit-set is a method subcommand: --help exits 0 and the audit runs', async () => {
  const help = await cli(['audit-set', '--help']);
  expect(help.code).toBe(0);
  expect(help.stdout).toContain('audit-set --in DIR');
  const root = await mkdtemp(join(tmpdir(), 'method-audit-'));
  roots.push(root);
  const photo = localMethodPixels();
  const png = encodeRgba8Png({ ...photo, data: photo.rgba });
  for (const name of ['a.png', 'b.png', 'c.png']) await writeFile(join(root, name), png);
  const result = await cli(['audit-set', '--in', root]);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ schema: 'catalogue-set-audit-v1', count: 3 });
}, CLI_PROCESS_TIMEOUT_MS);
