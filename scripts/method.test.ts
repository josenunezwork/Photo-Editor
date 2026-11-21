import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';

const exec = promisify(execFile);
const roots: string[] = [];
afterEach(async () => {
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
  return { input, out, run };
}

async function cli(args: string[], settings?: string) {
  try {
    const result = await exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', ...args], {
      env: { ...process.env, GIMPSHOP_ENGINE_SETTINGS: settings, GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' },
      timeout: 20_000,
    });
    return { ...result, code: 0 };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    if (typeof failure.code !== 'number' || failure.stdout === undefined || failure.stderr === undefined) throw error;
    return { code: failure.code, stdout: failure.stdout, stderr: failure.stderr };
  }
}

it('documents machine output, dry-run, and verification on resume in run help', async () => {
  const result = await cli(['run', '-h']);
  expect(result.code).toBe(0);
  expect(result.stderr).toBe('');
  expect(result.stdout).toMatch(/--json .*stdout/i);
  expect(result.stdout).toMatch(/--dry-run .*without decoding/i);
  expect(result.stdout).toMatch(/--resume .*verif/i);
});

it('reports a recursive dry-run without decoding photos, starting work, or creating the output directory', async () => {
  const { out, run } = await setup();
  const result = await run('--dry-run');
  expect(result.code, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    type: 'dry-run', count: 2, planned: 2, written: 0, needsCheck: 0, providerRequests: 0, providerSpend: 0,
    photos: [
      { source: 'broken.png', status: 'planned', reason: null, outputPath: null },
      { source: 'product/good.png', status: 'planned', reason: null, outputPath: null },
    ],
  });
  await expect(access(out)).rejects.toMatchObject({ code: 'ENOENT' });
  const invalid = await run('--dry-run', '--parameters', '{"margin":5}');
  expect(invalid).toMatchObject({ code: 1, stdout: '' });
  expect(invalid.stderr).toContain('parameter-out-of-range');
  await expect(access(out)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('writes a single JSON summary with verified output paths on partial failure', async () => {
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
});

it.skipIf(process.platform === 'win32')('reports a named pipe and continues without waiting for a writer', async () => {
  const { input, run } = await setup();
  await exec('mkfifo', [join(input, 'a-pipe.png')]);

  const result = await run('--json', '--jobs', '1', '--brand-marks', 'off');

  expect(result.code, result.stderr).toBe(2);
  expect(JSON.parse(result.stdout)).toMatchObject({
    count: 3, written: 1, needsCheck: 2,
    photos: [
      { source: 'a-pipe.png', status: 'needs-check', reason: expect.stringMatching(/regular file/), outputPath: null },
      { source: 'broken.png', status: 'needs-check' },
      { source: 'product/good.png', status: 'written' },
    ],
  });
});
