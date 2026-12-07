import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { fixture, inCapSize, consistencyCli } from './consistency.process.shared';

it('accepts an explicit view and finish sidecar through the CLI and carries its targets through fix', async () => {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-comparable-'));
  const input = join(root, 'input'), mapping = join(root, 'views.json');
  const report = join(root, 'report'), fixed = join(root, 'fixed'), legacy = join(root, 'legacy');
  const frames = [
    ['front', 'matte', 167, 224],
    ['front', 'matte', 186, 245],
    ['rear', 'matte', 77, 228],
    ['rear', 'matte', 92, 234],
    ['front', 'gloss', 141, 239],
    [null, null, 130, 215],
  ] as const;
  const pathFor = (i: number) => 'SKU_0' + (i + 1) + '.png';
  const cli = (...args: string[]) => promisify(execFile)(process.execPath,
    ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/consistencyCli.ts', ...args], { timeout: 75_000 });
  const measureArgs = (out: string) => ['--input', input, '--out', out, '--width', '96', '--height', '96'];
  try {
    await mkdir(input);
    for (const [i, [, , product, paper]] of frames.entries()) {
      const data = new Uint8Array(96 * 96 * 4);
      for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
        const value = x >= 24 && x < 72 && y >= 20 && y < 76 ? product : paper;
        data.set([value, value, value, 255], (y * 96 + x) * 4);
      }
      await writeFile(join(input, pathFor(i)), encodeRgba8Png({ width: 96, height: 96, data }));
    }
    await cli(...measureArgs(legacy));
    const rows = frames.flatMap(([view, finish], i) => view ? [{ path: pathFor(i), view, finish }] : []);
    const refused = [
      [[rows[0], { ...rows[0], view: 'rear' }], 'Duplicate comparable view source'],
      [[{ ...rows[0], finish: undefined }], 'Each comparable view needs'],
      [[{ ...rows[0], view: 'Front' }], 'Each comparable view needs'],
      [[{ ...rows[0], path: 'rear.jpg' }], 'Unknown comparable view source'],
    ] as const;
    for (const [metadata, stderr] of refused) {
      await writeFile(mapping, JSON.stringify(metadata));
      await expect(cli(...measureArgs(report), '--comparable-views', mapping)).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining(stderr) });
      expect(await readdir(root)).not.toContain('report');
    }
    await writeFile(mapping, JSON.stringify(rows));
    const measured = await cli(...measureArgs(report), '--comparable-views', mapping);
    expect(JSON.parse(measured.stdout).comparableViews).toEqual({ eligiblePairs: 2 });
    const legacyReport = JSON.parse(await readFile(join(legacy, 'report.json'), 'utf8'));
    const annotatedReport = JSON.parse(await readFile(join(report, 'report.json'), 'utf8'));
    expect(annotatedReport.backdropTarget).toEqual(legacyReport.backdropTarget);
    expect(annotatedReport.rows.map((row: { comparableView?: string }) => row.comparableView)).toEqual([
      'front/matte', 'front/matte', 'rear/matte', 'rear/matte', 'front/gloss', null,
    ]);
    const correction = await cli('--report', join(report, 'report.json'), '--out', fixed, '--on-error', 'report-and-continue');
    expect(JSON.parse(correction.stdout).comparableViews).toEqual({ eligiblePairs: 2, subjectCorrections: 4 });
    const manifest = JSON.parse(await readFile(join(fixed, 'manifest.json'), 'utf8'));
    const corrected = manifest.rows.map((row: { operations: { exposureEv: number } }, i: number) =>
      annotatedReport.rows[i].measurement.exposure + row.operations.exposureEv);
    expect(corrected[0]).toBeCloseTo(corrected[1], 6);
    expect(corrected[2]).toBeCloseTo(corrected[3], 6);
    expect(corrected[0] - corrected[2]).toBeGreaterThan(1);
    expect(manifest.rows.slice(-2).map((row: { operations: { exposureEv: number } }) => row.operations.exposureEv)).toEqual([0, 0]);

    const prepareOut = join(root, 'prepare'), spec = join(root, 'spec.json'), listings = join(root, 'listings.json');
    const presentation = JSON.parse(await readFile('scripts/catalogue/fixtures/shop-presentation.json', 'utf8'));
    await writeFile(spec, JSON.stringify({ ...presentation, mark: null, stages: { separation: 'marketplace-cpu', tone: 'match' } }));
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'sku', title: 'Product', images: frames.map((_, i) => ({ path: pathFor(i) })) }] }));
    const prepared = await promisify(execFile)(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/cli.ts',
      '--listings', listings, '--assets', input, '--spec', spec, '--out', prepareOut, '--local-only', '--on-error', 'report-and-continue',
      '--comparable-views', mapping], { timeout: 75_000 });
    expect(prepared.stdout).toContain('"eligiblePairs":2,"subjectCorrections":4');
    const tonePlan = JSON.parse(await readFile(join(prepareOut, 'tone-plan.json'), 'utf8'));
    expect(Object.keys(tonePlan.groups)).toHaveLength(2);
    expect(tonePlan.comparableViews[pathFor(5)]).toBeNull();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it('continues past corrupt images and reports withheld rather than inventing a successful fix', async () => {
  const { root, input } = await fixture();
  const report = join(root, 'report'), fix = join(root, 'fix'), views = join(root, 'views.json');
  try {
    await writeFile(join(input, 'product-b/bad.png'), 'invalid');
    await writeFile(join(input, 'empty.png'), encodeRgba8Png({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) }));
    await writeFile(views, JSON.stringify({ schema: 'catalogue-comparable-views-v1', labels: [
      { path: 'product-b/bad.png', view: 'front', finish: 'matte' },
    ] }));
    const reportArgs = ['--input', input, '--out', report, ...inCapSize, '--comparable-views', views];
    const fixArgs = ['--report', join(report, 'report.json'), '--out', fix];
    const measured = await consistencyCli(reportArgs, 2);
    const corrected = await consistencyCli(fixArgs, 2);
    expect(JSON.parse(measured.stdout)).toMatchObject({ images: 5, errors: 1, unverifiedViews: 0 });
    const measurements = JSON.parse(await readFile(join(report, 'report.json'), 'utf8'));
    expect(measurements.rows).toContainEqual(expect.objectContaining({ path: 'product-b/bad.png', error: expect.any(String),
      comparableViewApproval: expect.objectContaining({ status: 'missing-digest' }) }));
    expect(JSON.parse(corrected.stdout)).toMatchObject({ fixed: 3, skipped: 2, withheld: 2, needsReview: 0, toneKept: 3 });
    expect(JSON.parse(await readFile(join(fix, 'triage.json'), 'utf8')).counts).toMatchObject({ failed: 1, abstained: 1, review: 0 });
    for (const [args, stdout] of [[reportArgs, measured.stdout], [fixArgs, corrected.stdout]] as const) {
      expect((await consistencyCli([...args, '--resume', '--on-error', 'report-and-continue'])).stdout).toBe(stdout);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120000);
