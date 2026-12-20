import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const exec = promisify(execFile);

async function entry(script: string, args: string[]) {
  try {
    const result = await exec(process.execPath, ['node_modules/vite-node/vite-node.mjs', script, ...args]);
    return { ...result, code: 0 };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    if (typeof failure.code !== 'number' || failure.stdout === undefined || failure.stderr === undefined) throw error;
    return { stdout: failure.stdout, stderr: failure.stderr, code: failure.code };
  }
}

// Each entry point runs scripts/catalogue/auditSet.ts runAuditSetCommand; the alias must exit like the catalogue.
const ENTRIES: [string, string, string[]][] = [
  ['catalogue:prepare', 'scripts/catalogue/cli.ts', []],
  ['method', 'scripts/method.ts', []],
];

for (const [name, script] of ENTRIES) {
  it.concurrent(`${name} audit-set with an unknown option exits 2 with the catalogue message prefix`, async () => {
    const result = await entry(script, ['audit-set', '--bogus']);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^Catalogue preparation refused: Unknown option --bogus\./u);
    expect(result.stdout).toBe('');
  });

  it.concurrent(`${name} audit-set --help exits 0 and prints the usage`, async () => {
    const result = await entry(script, ['audit-set', '--help']);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('audit-set --in DIR');
  });
}

it.concurrent('method --help lists --keep-captions under Run options, not Create options', async () => {
  const result = await entry('scripts/method.ts', ['--help']);
  expect(result.code).toBe(0);
  const createStart = result.stdout.indexOf('Create options');
  const runStart = result.stdout.indexOf('Run options');
  expect(createStart).toBeGreaterThan(-1);
  expect(runStart).toBeGreaterThan(createStart);
  const createSection = result.stdout.slice(createStart, runStart);
  const runSection = result.stdout.slice(runStart);
  expect(createSection).not.toContain('--keep-captions');
  expect(runSection).toContain('--keep-captions');
  expect(result.stdout).toContain('audit-set --in DIR [--out DIR] [--limit N] [--recursive]');
  expect(result.stdout).toContain('HEIC/HEIF and DNG');
}, 60_000);

it.concurrent('catalogue:prepare accepts -h and --help alongside other flags without starting work', async () => {
  const [shortHelp, lateHelp] = await Promise.all([
    entry('scripts/catalogue/cli.ts', ['-h']),
    entry('scripts/catalogue/cli.ts', ['--listings', 'unused', '--help']),
  ]);
  for (const result of [shortHelp, lateHelp]) {
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain('npm run catalogue:prepare');
    expect(result.stderr).toBe('');
  }
}, 60_000);

it.concurrent('catalogue:tone accepts --help, -h, and bare -- without starting Chromium', async () => {
  const [longHelp, shortHelp, dashedHelp] = await Promise.all([
    entry('scripts/catalogueTone/cli.ts', ['--help']),
    entry('scripts/catalogueTone/cli.ts', ['-h']),
    entry('scripts/catalogueTone/cli.ts', ['--', '--help']),
  ]);
  for (const result of [longHelp, shortHelp, dashedHelp]) {
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toContain('Usage: catalogue:tone');
    expect(result.stderr).toBe('');
  }
}, 60_000);
