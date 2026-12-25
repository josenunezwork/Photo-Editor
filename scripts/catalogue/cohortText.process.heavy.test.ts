import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { skipWithoutPillow } from './pillow.testFixture';

const execute = promisify(execFile);
const pythonTests = 'scripts/catalogue/cohortTextTests.py';
const cli = 'scripts/catalogue/consistencyCli.ts';
const env = { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' };

it.concurrent('identifies both layers in varied scenes and retains touching colour at both raster scales', async context => {
  skipWithoutPillow(context);
  await mkdir('.tmp', { recursive: true });
  await execute(resolveIsolatedPython(), ['-B', pythonTests], { timeout: 30_000, env });
}, 35_000);

it.concurrent('runs text estimation only by explicit opt-in and copies unlabelled source bytes', async context => {
  skipWithoutPillow(context);
  await mkdir('.tmp', { recursive: true });
  const base = resolve(await mkdtemp('.tmp/catalogue-cohort-text-'));
  const input = join(base, 'input'), out = join(base, 'out'), census = join(base, 'census.json');
  const args = ['node_modules/vite-node/vite-node.mjs', cli, '--input', input, '--out', out];
  const flags = ['--text-census', census, '--text-artwork', 'example-text'];
  try {
    // The refusal exits before reading input, so its cold start overlaps the Python fixture preparation.
    await Promise.all([
      execute(resolveIsolatedPython(), ['-B', pythonTests, '--prepare', base], { timeout: 15_000, env }),
      expect(execute(process.execPath, [...args, ...flags], { env })).rejects.toThrow('requires --remove-shared-overlay'),
    ]);
    const { stdout } = await execute(process.execPath, [...args, '--remove-shared-overlay', ...flags], { env, timeout: 30_000 });
    const report = JSON.parse(await readFile(join(out, 'shared-overlay.json'), 'utf8'));
    const decisions: { path: string; output: string; status: string; enteredInversion?: boolean }[] = report.rows;
    const candidates = decisions.filter(row => row.status === 'removed');
    const originals = decisions.filter(row => row.status === 'abstained');
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every(row => row.enteredInversion)).toBe(true);
    expect(originals).toContainEqual(expect.objectContaining({ path: 'sample-6.png' }));
    expect(JSON.parse(stdout)).toMatchObject({ removed: candidates.length, abstained: originals.length, cohorts: 1 });
    expect(report).toMatchObject({ localOnly: true, providerRequests: 0 });
    expect(report.cohorts[0]).toMatchObject({ distinctScenes: 6, encoding: 'gamma-sRGB' });
    expect(report.rows.filter((row: { enteredPhotoFit?: boolean }) => row.enteredPhotoFit)).toHaveLength(6);
    expect(report.rows[4].registration.scale).toBeCloseTo(.83, 2);
    expect(report.rows[5].registration.scale).toBeCloseTo(1.1, 2);
    for (const row of originals) {
      expect(await readFile(join(out, row.output))).toEqual(await readFile(join(input, row.path)));
    }
    await expect(execute(process.execPath, [...args, '--remove-shared-overlay', ...flags], { env })).rejects.toThrow('File exists');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 180_000);
