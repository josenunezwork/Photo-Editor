import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { hash } from './identity';
import type { Manifest } from './report';

const execute = promisify(execFile), fixtures = resolve('scripts/catalogue/fixtures');
const read = async (root: string): Promise<Manifest> => JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as Manifest;
async function cli(root: string, args: string[] = [], spec = join(fixtures, 'shop-presentation.json'), listings = join(fixtures, 'listings.json'), assets = fixtures) {
  return execute(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/cli.ts', '--listings', listings, '--assets', assets,
    '--spec', spec, '--out', root, '--local-only', '--on-error', 'report-and-continue', ...args], { timeout: 55_000, maxBuffer: 2 * 1024 ** 2 });
}

// The round trip runs separate time-limited CLI processes for each prepare and retry.
it('conducts six survey listings through actual shipped stages, with corruption, deterministic bytes and resumable selective retries', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-process-')), first = join(base, 'first'), second = join(base, 'second');
  const dry = await cli(join(base, 'dry'), ['--dry-run']);
  expect(dry.stdout).toContain('Dry run');
  expect(dry.stdout).toContain('"action":"prepare"');
  expect(dry.stdout).toContain('"filenames":[');
  expect(dry.stdout).toContain('"width": 256');
  expect(await readdir(base)).not.toContain('dry');
  const initial = await cli(first), repeat = await cli(second);
  expect(initial.stderr).toBe(''); expect(repeat.stderr).toBe('');
  const a = await read(first), b = await read(second);
  expect(new Set(a.rows.map(row => row.listingId)).size).toBe(6);
  expect(a.rows).toHaveLength(8);
  expect(a.listingSnapshots[a.rows[0]!.listingSnapshotSha256]?.attributes).toBeTruthy();
  expect(a.rows.filter(row => row.outputs.length)).toHaveLength(7);
  expect(a.rows.find(row => row.listingId === 'SKU-002')).toMatchObject({
    status: 'held',
    exceptions: expect.arrayContaining([
      expect.objectContaining({ stage: 'qc', blocking: true, reason: 'segmentation:fail', evidence: expect.anything() }),
      expect.objectContaining({ stage: 'qc', reason: 'debris:fail', evidence: expect.anything() }),
    ]),
  });
  const corrupt = a.rows.find(row => row.sourceImage.endsWith('SKU-020__03.png'))!;
  expect(corrupt.status).toBe('error');
  expect(corrupt.exceptions[0]?.stage).toBe('marketplace');
  expect(corrupt.exceptions[0]?.evidence).toBeTruthy();
  const details = JSON.parse(await readFile(join(first, 'summary.json'), 'utf8')) as { errors: number; rows: { imageId: string; elapsedMs: number; reasons: unknown[]; nextStep: string }[] };
  expect(details.errors).toBe(1);
  expect(details.rows).toHaveLength(a.rows.length);
  expect(details.rows.every(row => row.elapsedMs > 0)).toBe(true);
  expect(details.rows.find(row => row.imageId === corrupt.imageId)).toMatchObject({ reasons: expect.any(Array), nextStep: expect.stringContaining('--resume') });
  const plannedResume = await cli(first, ['--resume', '--dry-run']);
  expect(plannedResume.stdout.match(/"action":"reuse"/gu)).toHaveLength(7);
  expect(plannedResume.stdout.match(/"action":"retry"/gu)).toHaveLength(1);
  expect((await read(first)).rows).toEqual(a.rows);
  expect(a.rows.filter(row => row.listingId === 'SKU-005').map(row => row.imageOrder)).toEqual([1, 2]);
  for (const row of a.rows) {
    expect(row.approvedForRelease).toBe(false);
    expect(row.url).toMatch(/^https:\/\/example.invalid/u);
    const other = b.rows.find(item => item.imageId === row.imageId)!;
    expect(row.sourceSha256).toBe(other.sourceSha256);
    expect(row.outputs.map(output => output.sha256)).toEqual(other.outputs.map(output => output.sha256));
    for (const output of row.outputs) {
      const bytes = await readFile(join(first, output.path));
      expect(hash(bytes)).toBe(output.sha256);
      expect(bytes.equals(await readFile(join(second, other.outputs.find(item => item.size === output.size)!.path)))).toBe(true);
    }
  }
  const exceptions = JSON.parse(await readFile(join(first, 'exceptions.json'), 'utf8')) as { rows: { stage: string }[] };
  expect(exceptions.rows.some(row => row.stage === 'marketplace')).toBe(true);
  const before = JSON.stringify(a.rows);
  const resumed = await cli(first, ['--resume']);
  expect(resumed.stdout).toContain(`SKU-020 image ${corrupt.imageOrder}: error`);
  const resumedRows = (await read(first)).rows;
  expect(JSON.stringify(resumedRows.filter(row => row.imageId !== corrupt.imageId))).toBe(JSON.stringify(a.rows.filter(row => row.imageId !== corrupt.imageId)));
  expect(resumedRows.find(row => row.imageId === corrupt.imageId)!.evidenceDirectory).toContain('attempt-000002');
  expect(JSON.stringify(a.rows)).toBe(before);
  const forced = await cli(first, ['--only', 'SKU-005']);
  expect(forced.stdout).toContain('SKU-005 image 2:');
  const retried = await read(first);
  expect(retried.rows.find(row => row.listingId === 'SKU-005')!.evidenceDirectory).toContain('attempt-000002');
  expect(retried.rows.find(row => row.listingId === 'SKU-003')).toEqual(a.rows.find(row => row.listingId === 'SKU-003'));
  const damage = retried.rows.find(row => row.listingId === 'SKU-005')!.outputs[0]!;
  await writeFile(join(first, damage.path), Buffer.from('damaged evidence'));
  await cli(first, ['--resume']);
  expect(await readFile(join(first, damage.path), 'utf8')).toBe('damaged evidence');
  const repaired = (await read(first)).rows.find(row => row.listingId === 'SKU-005')!.outputs[0]!;
  expect(repaired.path).not.toBe(damage.path);
  expect(hash(await readFile(join(first, repaired.path)))).toBe(damage.sha256);
  expect(await readFile(join(first, 'summary.md'), 'utf8')).toContain('title/picture mismatch');
  const unavailable = join(base, 'unavailable.json');
  const spec = JSON.parse(await readFile(join(fixtures, 'shop-presentation.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(unavailable, JSON.stringify({ ...spec, mark: null, stages: { separation: 'missing', tone: 'none' } }));
  await expect(cli(join(base, 'unavailable'), [], unavailable)).rejects.toMatchObject({ code: 2 });
  expect(await readdir(base)).not.toContain('unavailable');
  const brokenJson = join(base, 'broken.json');
  await writeFile(brokenJson, '{');
  await expect(cli(join(base, 'broken'), [], brokenJson)).rejects.toMatchObject({ code: 2, stderr: expect.stringContaining('Fix this file and rerun') });
}, 180_000);

it('resumes its own retained large listing metadata without duplicating it per image', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-metadata-')), out = join(base, 'out'), listings = join(base, 'listings.json'), specFile = join(base, 'spec.json');
  const spec = JSON.parse(await readFile(join(fixtures, 'shop-presentation.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(specFile, JSON.stringify({ ...spec, mark: null }));
  await writeFile(listings, JSON.stringify({ listings: [{ id: 'large', title: 'Large metadata', facts: 'x'.repeat(1024 ** 2), images: Array.from({ length: 40 }, (_, i) => ({ path: `missing-${i}.png` })) }] }));
  await cli(out, [], specFile, listings);
  const bytes = await readFile(join(out, 'manifest.json'));
  expect(bytes.length).toBeLessThan(4 * 1024 ** 2);
  expect((await read(out)).rows).toHaveLength(40);
  await cli(out, ['--resume'], specFile, listings);
  expect((await read(out)).rows.every(row => row.exceptions[0]?.stage === 'source')).toBe(true);
}, 60_000);

it('runs headless editor separation, set-level tone: match and post-JPEG qualification unattended', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-editor-')), out = join(base, 'out'), specFile = join(base, 'spec.json');
  const spec = JSON.parse(await readFile(join(fixtures, 'shop-presentation.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(specFile, JSON.stringify({
    ...spec,
    format: 'jpeg',
    quality: 95,
    mark: null,
    shadow: 'keep',
    blockingQc: ['segmentation', 'drift'],
    stages: { separation: 'editor', tone: 'match' },
  }));
  const run = await cli(out, ['--only', 'SKU-003', 'SKU-005', 'SKU-006'], specFile);
  expect(run.stderr).toBe('');
  const manifest = await read(out);
  const sku5 = manifest.rows.find(row => row.listingId === 'SKU-005')!;
  const sku6 = manifest.rows.find(row => row.listingId === 'SKU-006')!;
  const sku3 = manifest.rows.find(row => row.listingId === 'SKU-003')!;
  expect(sku5.status).toBe('prepared');
  expect(sku5.approvedForRelease).toBe(true);
  expect(sku6.status).toBe('prepared');
  expect(sku6.approvedForRelease).toBe(true);
  expect(sku3.status).toBe('held');
  expect(sku3.approvedForRelease).toBe(false);
  const tonePlan = JSON.parse(await readFile(join(out, 'tone-plan.json'), 'utf8')) as {
    schema: string; groups: Record<string, { referenceCount: number }>; adjustments: Record<string, { exposureEv: number }>;
  };
  const readReferences = () => readFile(join(out, 'tone-references.json'), 'utf8').then(bytes => JSON.parse(bytes) as { rowCount: number; captureCount: number; comparablePeerCount: number });
  const beforeReferences = await readReferences();
  expect(tonePlan).toMatchObject({ schema: 'catalogue-tone-plan-v1', scope: 'product-groups' });
  expect(tonePlan.groups['sku:sku-005']?.referenceCount).toBe(2);
  expect(tonePlan.adjustments[sku6.imageId]?.exposureEv).toBe(0);

  const sourceListings = JSON.parse(await readFile(join(fixtures, 'listings.json'), 'utf8')) as { listings: { id: string; images: { path: string; id?: string }[] }[] };
  const sku = sourceListings.listings.find(row => row.id === 'SKU-005')!;
  const original = sku.images[1]!;
  sku.images.push(...Array.from({ length: 4 }, (_, index) => ({ ...original, id: `copy-${index}` })));
  const listingsFile = join(base, 'listings.json');
  await writeFile(listingsFile, JSON.stringify(sourceListings));
  await cli(out, ['--resume', '--only', 'SKU-003', 'SKU-005', 'SKU-006'], specFile, listingsFile);
  const repeated = JSON.parse(await readFile(join(out, 'tone-plan.json'), 'utf8')) as typeof tonePlan;
  expect(await readReferences()).toEqual({ ...beforeReferences, rowCount: beforeReferences.rowCount + 4 });
  expect(repeated.groups).toEqual(tonePlan.groups);
  const resumed = await read(out);
  const skuRows = resumed.rows.filter(row => row.listingId === 'SKU-005');
  expect(new Set(skuRows.map(row => row.imageId)).size).toBe(6);
  const beforeById = new Map(manifest.rows.map(row => [row.imageId, row]));
  for (const row of resumed.rows) {
    const before = beforeById.get(row.imageId);
    if (!before) continue;
    expect(repeated.adjustments[row.imageId]).toEqual(tonePlan.adjustments[row.imageId]);
    expect(row.outputs.map(output => output.sha256)).toEqual(before.outputs.map(output => output.sha256));
  }
}, 120_000);

it('applies the approved baseline only to matching listing roles and views and reports a clamped size', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-baseline-'));
  try {
    const out = join(base, 'out'), assets = join(base, 'assets'), spec = join(base, 'spec.json'), listings = join(base, 'listings.json');
    await mkdir(assets);
    const width = 240, height = 200, data = new Uint8Array(width * height * 4);
    for (let y = 70; y < 120; y++) for (let x = 20; x < 220; x++) data.set([80, 100, 120, 255], (y * width + x) * 4);
    await writeFile(join(assets, 'product.png'), encodeRgba8Png({ width, height, data }));
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'case', title: 'Case', images: [
      { id: 'front', path: 'product.png', role: 'product', view: 'front' },
      { id: 'floating', path: 'product.png', role: 'product', view: 'floating' },
      { id: 'detail', path: 'product.png', role: 'detail', view: 'front' },
    ] }] }));
    await writeFile(spec, JSON.stringify({ version: 1, background: '#ffffff', format: 'png', quality: 95,
      sizes: [{ name: 'shop', width: 240, height: 200 }], framing: { rule: 'centre', margin: 0.1,
        baseline: { fraction: 0.92, role: 'product', view: 'front' } },
      mark: null, filename: '{imageId}-{size}.{ext}', blockingQc: [], stages: { separation: 'editor', tone: 'none' },
    }));
    await cli(out, [], spec, listings, assets);
    const { rows } = await read(out);
    const front = rows.find(row => row.image.id === 'front')!;
    const floating = rows.find(row => row.image.id === 'floating')!;
    const detail = rows.find(row => row.image.id === 'detail')!;
    expect(front.outputs[0]?.evidence).toMatchObject({ baseline: { status: 'clamped', requested: 0.92, actual: 0.9, sourceContactY: 120 },
      qualification: { verdict: 'pass' } });
    expect(front.exceptions).toContainEqual(expect.objectContaining({ stage: 'framing', reason: 'baseline-clamped', blocking: false }));
    expect(floating.outputs[0]?.evidence).not.toHaveProperty('baseline');
    expect(detail.outputs[0]?.evidence).not.toHaveProperty('baseline');
    expect(floating.outputs[0]?.sha256).toBe(detail.outputs[0]?.sha256);
    expect(front.outputs[0]?.sha256).not.toBe(floating.outputs[0]?.sha256);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 55_000);
