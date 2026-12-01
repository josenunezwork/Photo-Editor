import { mkdtemp, mkdir, readFile, writeFile, symlink, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { reportCatalogue, fixCatalogue } from './consistencyIO';

async function fixture(background = [255, 255, 255]) {
  const root = await mkdtemp(join(tmpdir(), 'consistency-')), input = join(root, 'input');
  await mkdir(join(input, 'product-a'), { recursive: true });
  await mkdir(join(input, 'product-b'));
  for (const [path, colour] of [['product-a/1.png', 80], ['product-a/2.png', 120], ['product-b/1.png', 140]] as const) {
    const data = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) data.set([...background, 255], i * 4);
    for (let y = 15; y < 45; y++) for (let x = 12; x < 40; x++) data.set([colour, 40, 60, 255], (y * 64 + x) * 4);
    await writeFile(join(input, path), encodeRgba8Png({ width: 64, height: 64, data }));
  }
  return { root, input };
}
const policy = { width: 80, height: 100, margin: 0.1 };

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

it('reports product sets, fixes offline, preserves originals and produces identical image and manifest bytes across reruns', async () => {
  const { root, input } = await fixture([250, 244, 240]), report = join(root, 'report');
  const original = await readFile(join(input, 'product-a/1.png'));
  expect(await reportCatalogue(input, report, policy)).toMatchObject({ images: 3, sets: 2, errors: 0 });
  const reportPath = join(report, 'report.json');
  const data = JSON.parse(await readFile(reportPath, 'utf8')) as { rows: { flags: unknown[] }[]; coverage: string[]; backdropTarget: { referenceCount: number } };
  expect(data.backdropTarget.referenceCount).toBe(3);
  expect(data.rows.every(r => r.flags.length > 0)).toBe(true);
  expect(data.coverage.join(' ')).toContain('marketplace:batch');
  const first = join(root, 'first'), second = join(root, 'second');
  expect(await fixCatalogue(reportPath, first)).toMatchObject({ fixed: 3, withheld: 0 });
  await fixCatalogue(reportPath, second);
  const manifest = JSON.parse(await readFile(join(first, 'manifest.json'), 'utf8')) as { rows: { afterFlags: { metric: string }[] }[] };
  expect(manifest.rows.every(row => !row.afterFlags.some(flag => flag.metric === 'white-balance-against-set'))).toBe(true);
  expect(await readFile(join(first, 'manifest.json'))).toEqual(await readFile(join(second, 'manifest.json')));
  for (const file of await readdir(join(first, 'images'))) expect(await readFile(join(first, 'images', file))).toEqual(await readFile(join(second, 'images', file)));
  expect(await readFile(join(input, 'product-a/1.png'))).toEqual(original);
  expect(await readFile(join(first, 'contact-sheet.html'), 'utf8')).toContain('Before');
  const performance = JSON.parse(await readFile(join(first, 'performance.json'), 'utf8')) as { images: { peakRssMiB: number; wallMs: number }[] };
  expect(performance.images.every(r => r.peakRssMiB > 0 && r.wallMs > 0)).toBe(true);
  await expect(fixCatalogue(reportPath, first)).rejects.toThrow(/EEXIST/u);
}, 120000);
it('fails closed before output on stale source hashes, escaping symlinks and nested output', async () => {
  const { root, input } = await fixture(), report = join(root, 'report');
  await reportCatalogue(input, report, policy);
  const invalid = JSON.parse(await readFile(join(report, 'report.json'), 'utf8'));
  invalid.sets['folder:product-a'].whiteBalance = [null, 0];
  await writeFile(join(root, 'invalid.json'), JSON.stringify(invalid));
  await expect(fixCatalogue(join(root, 'invalid.json'), join(root, 'invalid-out'))).rejects.toThrow('Invalid white balance target');
  expect(await readdir(root)).not.toContain('invalid-out');
  await writeFile(join(input, 'product-a/1.png'), 'changed');
  await expect(fixCatalogue(join(report, 'report.json'), join(root, 'stale'))).rejects.toThrow('Source changed');
  expect(await readdir(root)).not.toContain('stale');
  await expect(reportCatalogue(input, join(input, 'nested'), policy)).rejects.toThrow('Output must be separate');
  await symlink(join(root, 'report'), join(input, 'escape'));
  await expect(reportCatalogue(input, join(root, 'escape-out'), policy)).rejects.toThrow('symlinks are refused');
}, 120000);
it('continues past corrupt images and reports withheld rather than inventing a successful fix', async () => {
  const { root, input } = await fixture();
  await writeFile(join(input, 'product-b/bad.png'), 'invalid');
  const report = join(root, 'report');
  expect(await reportCatalogue(input, report, policy)).toMatchObject({ images: 4, errors: 1 });
  expect(await fixCatalogue(join(report, 'report.json'), join(root, 'fix'))).toMatchObject({ fixed: 3, withheld: 1 });
}, 120000);

it('writes graded partial candidates for uncertain products and lifestyle sets, with explicit skip reasons', async () => {
  const { root, input } = await fixture();
  await mkdir(join(input, 'lifestyle'));
  for (const n of [1, 2]) {
    const data = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) data.set(i % 2 ? [50, 110, 150, 255] : [130, 70, 45, 255], i * 4);
    await writeFile(join(input, 'lifestyle', n + '.png'), encodeRgba8Png({ width: 64, height: 64, data }));
  }
  const shadow = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i++) shadow.set([242, 240, 238, 255], i * 4);
  for (let y = 15; y < 45; y++) for (let x = 15; x < 45; x++) shadow.set([80, 40, 60, 255], (y * 64 + x) * 4);
  for (let y = 45; y < 49; y++) for (let x = 15; x < 45; x++) shadow.set([220, 218, 216, 255], (y * 64 + x) * 4);
  await writeFile(join(input, 'product-a', 'shadow.png'), encodeRgba8Png({ width: 64, height: 64, data: shadow }));
  const colouredBackdrop = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i++) colouredBackdrop.set([135, 175, 205, 255], i * 4);
  for (let y = 15; y < 45; y++) for (let x = 15; x < 45; x++) colouredBackdrop.set([80, 40, 60, 255], (y * 64 + x) * 4);
  for (let y = 15; y < 45; y++) colouredBackdrop.set([220, 200, 40, 255], (y * 64 + 15) * 4);
  await writeFile(join(input, 'product-a', 'coloured.png'), encodeRgba8Png({ width: 64, height: 64, data: colouredBackdrop }));
  await writeFile(join(input, 'product-a', 'empty.png'), encodeRgba8Png({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) }));
  await reportCatalogue(input, join(root, 'report'), policy);
  const first = join(root, 'first'), second = join(root, 'second');
  expect(await fixCatalogue(join(root, 'report/report.json'), first)).toMatchObject({ fixed: 7, skipped: 1, backgroundConsistent: 4 });
  await fixCatalogue(join(root, 'report/report.json'), second);
  const bytes = await readFile(join(first, 'manifest.json'));
  expect(bytes).toEqual(await readFile(join(second, 'manifest.json')));
  const manifest = JSON.parse(bytes.toString()) as { rows: { path: string; status: string; withheld: string[]; afterFlags: { metric: string }[] | null; confidence: Record<string, { applied: boolean; confidence: string }>; operations: { mode: string } }[] };
  const lifestyle = manifest.rows.filter(row => row.path.startsWith('lifestyle/'));
  expect(lifestyle).toHaveLength(2);
  for (const row of lifestyle) {
    expect(row.status).toBe('corrected-partly');
    expect(row.operations.mode).toBe('tone-and-size-only');
    expect(row.confidence.exposure).toMatchObject({ applied: false, confidence: 'unavailable' });
    expect(row.withheld).toContain('tone kept: no comparable photos');
    expect(row.confidence.background.applied).toBe(false);
  }
  const shadowRow = manifest.rows.find(row => row.path.endsWith('shadow.png'))!;
  expect(shadowRow.status).toBe('corrected-partly');
  expect(shadowRow.confidence.whiteBalance.applied).toBe(false);
  expect(shadowRow.operations.mode).toBe('plain-background');
  expect(shadowRow.confidence.background).toMatchObject({ applied: true, confidence: 'medium' });
  expect(shadowRow.afterFlags?.some(flag => flag.metric === 'background-colour' || flag.metric === 'background-evenness')).toBe(false);
  const colouredRow = manifest.rows.find(row => row.path.endsWith('coloured.png'))!;
  expect(colouredRow.status).toBe('corrected-partly');
  expect(colouredRow.confidence.background.applied).toBe(false);
  expect(manifest.rows.find(row => row.path.endsWith('empty.png'))).toMatchObject({ status: 'skipped', withheld: expect.arrayContaining(['No visible pixels in source alpha']) });
  for (const file of await readdir(join(first, 'images'))) expect(await readFile(join(first, 'images', file))).toEqual(await readFile(join(second, 'images', file)));
  const sheetHtml = await readFile(join(first, 'contact-sheet.html'), 'utf8');
  expect(sheetHtml).toContain('tone-and-size-only');
  expect(sheetHtml).toContain('plain-background');
}, 120000);
