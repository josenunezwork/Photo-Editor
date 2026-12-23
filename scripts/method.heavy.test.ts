import { execFile, type ChildProcess } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';

const exec = promisify(execFile);

// Every test here runs the method CLI in a child process, all of them concurrently: the two that process photos take
// about 15-17 s on the Mac and about twice that on a GitHub runner, so the suite's 30 s default timed them out on CI,
// and the shorter ones wait behind them for CPU.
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
  const watched = (watch: (child: ChildProcess) => void, ...flags: string[]) =>
    cli(['run', '--method', method, '--in', input, '--out', out, ...flags], settings, watch);
  return { input, out, run, watched };
}

async function cli(args: string[], settings?: string, watch?: (child: ChildProcess) => void) {
  try {
    const running = exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', ...args], {
      env: { ...process.env, GIMPSHOP_ENGINE_SETTINGS: settings, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' },
    });
    watch?.(running.child);
    const result = await running;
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
  // One after the other: a run makes its output folder at once, and a dry run needs a new one.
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

it.concurrent('Ctrl+C finishes the photos in hand, and the same command goes on with the rest', async () => {
  const { input, run, watched } = await setup();
  const bytes = await readFile(join(input, 'product', 'good.png'));
  for (let i = 0; i < 8; i++) await writeFile(join(input, 'product', `${i}.png`), bytes);
  const stopped = await watched(child => {
    child.stderr!.on('data', chunk => { if (String(chunk).includes('[1/10]')) child.kill('SIGINT'); });
  }, '--json', '--jobs', '1');
  expect(stopped.code).toBe(1);
  expect(stopped.stderr).toContain('the photos in hand are being finished');
  expect(stopped.stderr).toContain('Run the same command again');
  const continued = await run('--json', '--jobs', '1');
  const done = stopped.stderr.match(/^\[\d+\/10\]/gm)!.length;
  expect(done).toBeLessThan(10);
  expect(JSON.parse(continued.stdout)).toMatchObject({ count: 10, written: 9, thisRun: { alreadyDone: done } });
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
