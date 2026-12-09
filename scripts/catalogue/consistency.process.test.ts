import { createHash } from 'node:crypto';
import { readFile, rename, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { TONE_KEPT_FOLDER_UNVERIFIED } from '@/lib/marketplace/toneMatch';
import { fixture, inCapSize, consistencyCli } from './consistency.process.shared';

it('exits two for clean-source requests and zero only under report-and-continue', async () => {
  const { root, input } = await fixture();
  const report = join(root, 'report'), output = join(root, 'fixed');
  const measureArgs = ['--input', join(input, 'product-b')];
  try {
    await consistencyCli([...measureArgs, '--out', report, '--width', '80', '--height', '100']);
    const fixArgs = ['--report', join(report, 'report.json'), '--out', output];
    const refused = await consistencyCli(fixArgs, 2);
    expect(JSON.parse(refused.stdout)).toMatchObject({ fixed: 1, skipped: 0, needsReview: 0, needsCleanSource: 1 });
    const triagePath = join(output, 'triage.json'), csvPath = join(output, 'clean-source-requests.csv');
    const triage = await readFile(triagePath, 'utf8'), csv = await readFile(csvPath, 'utf8');
    const manifest = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8'));
    const candidate = join(output, manifest.rows[0].output), bytes = await readFile(candidate);
    for (const [mode, exit] of [['fail', 2], ['report-and-continue', 0]] as const) {
      const again = await consistencyCli([...fixArgs, '--resume', '--on-error', mode], exit);
      expect(again.stdout).toBe(refused.stdout);
      expect(await readFile(triagePath, 'utf8')).toBe(triage);
      expect(await readFile(csvPath, 'utf8')).toBe(csv);
      expect(await readFile(candidate)).toEqual(bytes);
    }
    const allowed = join(root, 'allowed');
    await consistencyCli([...measureArgs, '--out', allowed, '--width', '50', '--height', '50']);
    const control = await consistencyCli(['--report', join(allowed, 'report.json'), '--out', join(root, 'allowed-fixed')]);
    expect(JSON.parse(control.stdout)).toMatchObject({ fixed: 1, skipped: 0, needsReview: 0, needsCleanSource: 0 });
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);

it('exits zero for white studio candidates while retaining their partial correction and folder evidence', async () => {
  const { root, input } = await fixture();
  const report = join(root, 'report'), fixed = join(root, 'fixed');
  try {
    await rename(join(input, 'product-b', '1.png'), join(input, 'SKU_1.png'));
    const measure = await consistencyCli(['--input', input, '--out', report, ...inCapSize]);
    const fix = await consistencyCli(['--report', join(report, 'report.json'), '--out', fixed]);
    expect(JSON.parse(measure.stdout)).toMatchObject({ images: 3, errors: 0, unverifiedViews: 0, unverifiedFolders: 1 });
    expect(JSON.parse(measure.stdout).flags).toBeGreaterThan(0);
    expect(JSON.parse(fix.stdout)).toMatchObject({ images: 3, fixed: 3, fully: 0, partial: 3, skipped: 0,
      withheld: 0, toneKept: 3, needsReview: 0, unverifiedFolders: 1 });
    const manifest = JSON.parse(await readFile(join(fixed, 'manifest.json'), 'utf8'));
    expect(manifest.rows).toEqual([
      expect.objectContaining({ path: 'SKU_1.png', status: 'corrected-partly', withheld: expect.arrayContaining(['tone kept: no comparable photos']) }),
      ...['1.png', '2.png'].map(path => expect.objectContaining({ path: 'product-a/' + path, status: 'corrected-partly',
        withheld: expect.arrayContaining([TONE_KEPT_FOLDER_UNVERIFIED]) })),
    ]);
    expect(JSON.parse(await readFile(join(fixed, 'triage.json'), 'utf8')).counts).toMatchObject({ completed: 3, review: 0 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it('exits two for a view approval mismatch even when a candidate is written', async () => {
  const { root, input } = await fixture();
  const report = join(root, 'report'), mapping = join(root, 'views.json'), fix = join(root, 'fix');
  try {
    const path = 'product-a/1.png';
    const otherHash = createHash('sha256').update(await readFile(join(input, 'product-a/2.png'))).digest('hex');
    await writeFile(mapping, JSON.stringify({ schema: 'catalogue-comparable-views-v1', labels: [
      { path, view: 'front', finish: 'matte', sourceSha256: otherHash },
    ] }));
    const reportArgs = ['--input', input, '--out', report, ...inCapSize, '--comparable-views', mapping];
    const fixArgs = ['--report', join(report, 'report.json'), '--out', fix];
    for (const [args, summary] of [
      [reportArgs, { errors: 0, unverifiedViews: 1, unverifiedFolders: 1 }],
      [fixArgs, { fixed: 3, skipped: 0, needsReview: 1, toneKept: 2, unverifiedFolders: 1 }],
    ] as const) {
      const fail = await consistencyCli([...args, '--on-error', 'fail'], 2);
      const continued = await consistencyCli([...args, '--resume', '--on-error', 'report-and-continue']);
      expect(JSON.parse(fail.stdout)).toMatchObject(summary);
      expect(continued.stdout).toBe(fail.stdout);
    }
    const triage = JSON.parse(await readFile(join(fix, 'triage.json'), 'utf8'));
    expect(triage.counts).toMatchObject({ completed: 2, review: 1 });
    expect(triage.rows).toContainEqual(expect.objectContaining({ photo: path, status: 'review' }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
