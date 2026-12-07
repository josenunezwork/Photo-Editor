import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

it.each([false, true])('matches explicitly comparable captures by listing, view and finish in prepare (bound=%s)', async bound => {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-listing-views-'));
  const assets = join(root, 'assets'), out = join(root, 'prepare');
  const listings = join(root, 'listings.json'), mapping = join(root, 'views.json'), spec = join(root, 'spec.json');
  const frames = [
    ['front-a.png', 'front', 'matte', 150],
    ['front-b.png', 'front', 'matte', 190],
    ['nested/supplier_1.png', 'front', 'matte', 160],
    ['rear.png', 'rear', 'matte', 100],
    ['gloss.png', 'front', 'gloss', 110],
    ['unlabelled.png', null, null, 120],
    ['nested/supplier_2.png', 'front', 'matte', 130],
  ] as const;
  try {
    await mkdir(join(assets, 'nested'), { recursive: true });
    for (const [path, , , value] of frames) {
      const data = new Uint8Array(96 * 96 * 4).fill(255);
      for (let y = 20; y < 76; y++) for (let x = 24; x < 72; x++) data.set([value, value, value, 255], (y * 96 + x) * 4);
      await writeFile(join(assets, path), encodeRgba8Png({ width: 96, height: 96, data }));
    }
    const labels = frames.flatMap(([path, view, finish]) => view ? [{ path, view, finish }] : []);
    const replaced = 'front-a.png';
    if (bound) {
      const approvals = await Promise.all(labels.map(async label => ({
        ...label, sourceSha256: createHash('sha256').update(await readFile(join(assets, label.path))).digest('hex'),
      })));
      await writeFile(join(assets, replaced), await readFile(join(assets, 'rear.png')));
      await writeFile(mapping, JSON.stringify({ schema: 'catalogue-comparable-views-v1', labels: approvals }));
    } else await writeFile(mapping, JSON.stringify(labels));
    await writeFile(listings, JSON.stringify({ listings: [
      { id: 'SKU-100', title: 'Product A', images: frames.slice(0, -1).map(([path]) => ({ path })) },
      { id: 'SKU-200', title: 'Product B', images: [{ path: frames[6][0] }] },
    ] }));
    const presentation = JSON.parse(await readFile('scripts/catalogue/fixtures/shop-presentation.json', 'utf8'));
    await writeFile(spec, JSON.stringify({ ...presentation, mark: null, stages: { separation: 'editor', tone: 'match' } }));
    const prepared = await promisify(execFile)(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/cli.ts',
      '--listings', listings, '--assets', assets, '--spec', spec, '--out', out, '--local-only', '--on-error', 'report-and-continue',
      '--comparable-views', mapping], { timeout: 150_000 });
    expect(prepared.stdout).toContain(`"eligiblePairs":${bound ? 1 : 3}`);
    if (!bound) expect(prepared.stdout).toContain('"eligiblePairs":3,"subjectCorrections":2');
    const tonePlan = JSON.parse(await readFile(join(out, 'tone-plan.json'), 'utf8'));
    expect(tonePlan.eligibleComparablePairs).toBe(bound ? 1 : 3);
    expect(tonePlan.comparableViews['unlabelled.png']).toBeNull();
    expect(tonePlan.comparableViews[replaced]).toBe(bound ? null : 'front/matte');
    expect(Object.values(tonePlan.groups)).toEqual([expect.objectContaining({ referenceCount: bound ? 2 : 3 })]);
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'));
    for (const row of manifest.rows) {
      expect(row.outputs.length).toBeGreaterThan(0);
      if (!bound) {
        expect(tonePlan.adjustments[row.imageId].identity).toBe(row.sourceImage !== 'front-a.png' && row.sourceImage !== 'front-b.png');
      } else if (row.sourceImage === replaced) {
        expect(row.comparableViewApproval).toMatchObject({ status: 'source-mismatch' });
        expect(tonePlan.adjustments[row.imageId]).toMatchObject({ identity: true, exposureEv: 0, wbGains: [1, 1, 1] });
      } else if (row.sourceImage !== 'unlabelled.png') {
        expect(row.comparableViewApproval).toMatchObject({ status: 'verified' });
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);
