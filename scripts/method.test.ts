import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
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
  return { input, out, run };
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

it.concurrent('documents machine output, dry-run, and verification on resume in run help', async () => {
  const result = await cli(['run', '-h']);
  expect(result.code).toBe(0);
  expect(result.stderr).toBe('');
  expect(result.stdout).toMatch(/--json .*stdout/i);
  expect(result.stdout).toMatch(/--dry-run .*without decoding/i);
  expect(result.stdout).toMatch(/--resume .*verif/i);
  expect(result.stdout).toContain('--keep-captions');
  expect(result.stdout).toContain('--catalogue-release');
}, CLI_PROCESS_TIMEOUT_MS);

it.concurrent('rejects catalogue release with layer-program before reading a Look', async () => {
  const result = await cli(['run', '--catalogue-release', '--layer-program']);
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain('--catalogue-release cannot be combined with --layer-program');
}, CLI_PROCESS_TIMEOUT_MS);

it.concurrent('rejects a source JSON file above 1 MB before parsing it', async () => {
  const { input, run } = await setup();
  const list = join(input, 'sources.json');
  await writeFile(list, JSON.stringify(['broken.png']) + ' '.repeat(1024 * 1024));
  const result = await run('--dry-run', '--sources', '@' + list);
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/--sources.*1 MB/);
}, CLI_PROCESS_TIMEOUT_MS);
