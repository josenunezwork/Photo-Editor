import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

async function cli(args: string[]) {
  return promisify(execFile)(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/releaseCli.ts', ...args], { timeout: 90_000 })
    .then(result => ({ ...result, code: 0 }), (error: { code: number; stdout: string; stderr: string }) => error);
}
// A null exit code means the child was killed (the 90 s timeout, or a signal), not that it chose an exit code; say which.
const why = (run: { code: number | null; stderr: string; signal?: string | null; killed?: boolean }) =>
  `signal=${run.signal ?? 'none'} killed=${run.killed ?? false}\n${run.stderr}`;

it.concurrent('advertises the release command for --help and -h and exits one for invalid arguments', async () => {
  // Four independent processes: start them together so the cost is one start-up, not four.
  const [help, shortHelp, late, invalid] = await Promise.all([
    cli(['--help']),
    cli(['-h']),
    cli(['--in', 'unused', '--out', 'unused', '--help']),
    cli(['--in', 'unused', '--out', 'unused', '--paid']),
  ]);
  expect(help.code, help.stderr).toBe(0);
  expect(help.stdout).toContain('catalogue:release');
  expect(shortHelp.code, shortHelp.stderr).toBe(0);
  expect(shortHelp.stdout).toContain('catalogue:release');
  expect(late.code, late.stderr).toBe(0);
  expect(late.stdout).toContain('--dry-run');
  expect(invalid.code).toBe(1);
  expect(invalid.stderr).toContain('Unknown, repeated or missing argument');
}, 120_000);

it.concurrent('dry-run prints frame and Look settings, summarises on stderr, and still exits 0 when photos or subfolders are skipped', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-dry-cli-'));
  try {
    const cleanIn = join(root, 'clean-in'), skipIn = join(root, 'skip-in');
    await mkdir(cleanIn); await writeFile(join(cleanIn, 'a.jpg'), 'a.jpg');
    await mkdir(skipIn); await writeFile(join(skipIn, 'a.jpg'), 'a.jpg');
    await mkdir(join(skipIn, 'sub')); await writeFile(join(skipIn, 'sub', 'b.jpg'), 'b.jpg');
    const [clean, skipped] = await Promise.all([
      cli(['--in', cleanIn, '--out', join(root, 'clean-out'), '--dry-run']),
      cli(['--in', skipIn, '--out', join(root, 'skip-out'), '--dry-run']),
    ]);
    expect(clean.code, why(clean)).toBe(0);
    expect(JSON.parse(clean.stdout)).toMatchObject({
      dryRun: true, count: 1, skippedPhotos: 0,
      frame: { width: 2000, height: 2000 },
      look: { background: '#ffffff', margin: 0.075, shadow: 'keep', allowSmaller: true },
    });
    expect(clean.stderr).toContain('Dry run: 1 photos, frame 2000x2000');

    // Exit codes are an interface: a dry run exits 0 as it always has; the summary says what the real run would do.
    expect(skipped.code, why(skipped)).toBe(0);
    expect(JSON.parse(skipped.stdout)).toMatchObject({ dryRun: true, count: 1, skippedPhotos: 1 });
    expect(skipped.stderr).toContain('1 not read (the real run exits 2 for these)');
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);

it.concurrent('completes an unreadable-photo batch with exit two, a held reason and identical resumed report', async () => {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-cli-'));
  try {
    const input = join(root, 'input'), out = join(root, 'out');
    await mkdir(input); await writeFile(join(input, 'broken.jpg'), 'not a jpeg');
    const args = ['--in', input, '--out', out];
    const first = await cli(args);
    expect(first.code, why(first)).toBe(2);
    const report = JSON.parse(first.stdout);
    expect(report).toMatchObject({ complete: true, count: 1, released: 0, held: 1, exitCode: 2, providerRequests: 0 });
    expect(report.rows[0].reasons.length).toBeGreaterThan(0);
    expect(JSON.parse(await readFile(join(out, 'report.json'), 'utf8'))).toEqual(report);
    const second = await cli(args);
    expect(second.code, why(second)).toBe(2);
    expect(JSON.parse(second.stdout)).toEqual(report);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 240_000);
