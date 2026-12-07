import { createHash } from 'node:crypto';
import { readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { PNG } from 'pngjs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { PersistentPhotoWorker } from './batchSupervisor';
import { reportCatalogue, fixCatalogue, worker } from './consistencyIO';
import { fixture, policy } from './consistency.process.shared';

it('withholds a content-bound view when a different image takes its path', async () => {
  const { root, input } = await fixture();
  const front = 'product-a/1.png', peer = 'product-a/2.png', side = 'product-b/1.png';
  const mapping = join(root, 'views.json'), out = join(root, 'report');
  // Run the real measure/fix worker locally so the approval invariant does not depend on child startup time.
  const dispatch = vi.spyOn(PersistentPhotoWorker.prototype, 'request')
    .mockImplementation(work => worker(work as Parameters<typeof worker>[0]));
  try {
    const labels = await Promise.all([front, peer].map(async path => ({
      path, view: 'front', finish: 'painted',
      sourceSha256: createHash('sha256').update(await readFile(join(input, path))).digest('hex'),
    })));
    const boundFile = JSON.stringify({ schema: 'catalogue-comparable-views-v1', labels });
    await writeFile(mapping, boundFile);
    const initial = join(root, 'initial');
    const verified = await reportCatalogue(input, initial, policy, 'product-groups', false, false, mapping);
    expect(verified.comparableViews?.eligiblePairs).toBe(1);
    await writeFile(join(input, front), await readFile(join(input, side)));
    await writeFile(mapping, JSON.stringify(labels.map(({ path, view, finish }) => ({ path, view, finish }))));
    const legacy = await reportCatalogue(input, join(root, 'legacy'), policy, 'product-groups', false, false, mapping);
    expect(legacy.comparableViews?.eligiblePairs).toBe(1);

    await writeFile(mapping, boundFile);
    const bound = await reportCatalogue(input, out, policy, 'product-groups', false, false, mapping);
    expect(bound.comparableViews?.eligiblePairs).toBe(0);
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
    expect(report.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: front, comparableView: null, comparableViewApproval: expect.objectContaining({ status: 'source-mismatch' }) }),
      expect.objectContaining({ path: peer, comparableView: 'front/painted', comparableViewApproval: expect.objectContaining({ status: 'verified' }) }),
    ]));
    await fixCatalogue(join(out, 'report.json'), join(root, 'fixed'));
    const manifest = JSON.parse(await readFile(join(root, 'fixed', 'manifest.json'), 'utf8'));
    expect(manifest.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: front, operations: expect.objectContaining({ exposureEv: 0 }),
        comparableViewApproval: expect.objectContaining({ status: 'source-mismatch' }) }),
    ]));
    const staleOut = join(root, 'stale');
    const stale = await fixCatalogue(join(initial, 'report.json'), staleOut);
    expect(stale.comparableViews?.eligiblePairs).toBe(0);
    const staleManifest = JSON.parse(await readFile(join(staleOut, 'manifest.json'), 'utf8'));
    expect(staleManifest.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: front, comparableView: null, output: null,
        comparableViewApproval: expect.objectContaining({ status: 'source-changed-after-analysis' }) }),
      expect.objectContaining({ path: peer, operations: expect.objectContaining({ exposureEv: 0 }) }),
    ]));
    for (const path of [peer, side]) {
      const outputSha = (rows: Array<{ path: string; outputSha256: string }>) => rows.find(row => row.path === path)?.outputSha256;
      expect(outputSha(staleManifest.rows)).toBe(outputSha(manifest.rows));
    }
  } finally {
    dispatch.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

interface CaptureReport {
  sets: unknown;
  backdropTarget: unknown;
  rows: { path: string; captureIdentity?: string }[];
}
interface ReferenceCounts { rowCount: number; captureCount: number; comparablePeerCount: number }
interface FixedCaptureRow { path: string; output: string | null; outputSha256: string | null; operations: unknown; anchorAdjustment?: unknown }

it.each([false, true])('keeps independent output bytes with re-encoded copies and resume (hardware=%s)', async hardware => {
  const { root, input } = await fixture([241, 237, 233]);
  const photo = 'product-a/2.png';
  const original = await readFile(join(input, photo));
  const decoded = PNG.sync.read(original);
  const reencoded = PNG.sync.write(decoded, { deflateLevel: 0 });
  expect(reencoded.equals(original)).toBe(false);
  const paint = PNG.sync.read(original);
  for (let y = 15; y < 45; y++) for (let x = 12; x < 40; x++) paint.data[(y * 64 + x) * 4]++;
  const detail = { width: 63, height: 64, data: Buffer.concat(Array.from({ length: 64 }, (_, y) => decoded.data.subarray(y * 256, y * 256 + 252))) };
  const rear = PNG.sync.read(original);
  rear.data[(20 * 64 + 25) * 4 + 1] = 130;
  await writeFile(join(input, 'product-a/paint.png'), PNG.sync.write(paint));
  await writeFile(join(input, 'product-a/detail.png'), encodeRgba8Png(detail));
  await writeFile(join(input, 'product-a/rear.png'), PNG.sync.write(rear));
  const measurement = join(root, 'measure'), output = join(root, 'fix');
  const readReport = (name: string) => readFile(join(root, name, 'report.json'), 'utf8').then(bytes => JSON.parse(bytes) as CaptureReport);
  const readReferences = (name: string) => readFile(join(root, name, 'tone-references.json'), 'utf8').then(bytes => JSON.parse(bytes) as ReferenceCounts);
  const readManifest = (name: string) => readFile(join(root, name, 'manifest.json'), 'utf8').then(bytes => JSON.parse(bytes) as { rows: FixedCaptureRow[] });
  const signature = (row: FixedCaptureRow) => [row.outputSha256, row.operations, row.anchorAdjustment];
  try {
    await reportCatalogue(input, measurement, policy, 'product-groups', hardware);
    const first = await readReport('measure');
    const firstReferences = await readReferences('measure');
    expect(firstReferences).toMatchObject({ rowCount: 6, captureCount: 6 });
    await fixCatalogue(join(measurement, 'report.json'), output);
    const baseline = await readManifest('fix');
    for (let i = 0; i < 4; i++) await writeFile(join(input, 'product-a', `0-copy-${i}.png`), reencoded);
    for (const [measured, fixed, resume] of [['measure', 'fix', true], ['fresh-measure', 'fresh-fix', false]] as const) {
      await reportCatalogue(input, join(root, measured), policy, 'product-groups', hardware, resume);
      const report = await readReport(measured);
      expect(await readReferences(measured)).toEqual({ ...firstReferences, rowCount: 10 });
      expect(report.sets).toEqual(first.sets);
      expect(report.backdropTarget).toEqual(first.backdropTarget);
      if (hardware) {
        const capture = report.rows.find(row => row.path === photo)!.captureIdentity;
        expect(capture).toBeDefined();
        expect(report.rows.filter(row => row.captureIdentity === capture)).toHaveLength(5);
      }
      await fixCatalogue(join(root, measured, 'report.json'), join(root, fixed), resume);
      const result = await readManifest(fixed);
      expect(result.rows.every(row => row.output)).toBe(true);
      expect(new Set(result.rows.map(row => row.output)).size).toBe(10);
      for (const row of baseline.rows) expect(signature(result.rows.find(other => other.path === row.path)!)).toEqual(signature(row));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
