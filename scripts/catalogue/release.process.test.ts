import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

async function cli(args: string[]) {
  return promisify(execFile)(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/releaseCli.ts', ...args], { timeout: 90_000 })
    .then(result => ({ ...result, code: 0 }), (error: { code: number; stdout: string; stderr: string }) => error);
}

it.concurrent('advertises the release command and exits one for invalid arguments', async () => {
  // Three independent processes: start them together so the cost is one start-up, not three.
  const [help, late, invalid] = await Promise.all([
    cli(['--help']),
    cli(['--in', 'unused', '--out', 'unused', '--help']),
    cli(['--in', 'unused', '--out', 'unused', '--paid']),
  ]);
  expect(help.code, help.stderr).toBe(0);
  expect(help.stdout).toContain('catalogue:release');
  expect(late.code, late.stderr).toBe(0);
  expect(late.stdout).toContain('--dry-run');
  expect(invalid.code).toBe(1);
  expect(invalid.stderr).toContain('Unknown, repeated or missing argument');
}, 120_000);

it.concurrent('completes an unreadable-photo batch with exit two, a held reason and identical resumed report', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-cli-'));
  try {
    const input = join(root, 'input'), out = join(root, 'out');
    await mkdir(input); await writeFile(join(input, 'broken.jpg'), 'not a jpeg');
    const args = ['--in', input, '--out', out];
    const first = await cli(args);
    expect(first.code, first.stderr).toBe(2);
    const report = JSON.parse(first.stdout);
    expect(report).toMatchObject({ complete: true, count: 1, released: 0, held: 1, exitCode: 2, providerRequests: 0 });
    expect(report.rows[0].reasons.length).toBeGreaterThan(0);
    expect(JSON.parse(await readFile(join(out, 'report.json'), 'utf8'))).toEqual(report);
    const second = await cli(args);
    expect(second.code, second.stderr).toBe(2);
    expect(JSON.parse(second.stdout)).toEqual(report);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 240_000);
