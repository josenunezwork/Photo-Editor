import { mkdtemp, mkdir, readFile, writeFile, symlink, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { reportCatalogue, fixCatalogue } from './consistencyIO';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'consistency-')), input = join(root, 'input');
  await mkdir(join(input, 'product-a'), { recursive: true });
  await mkdir(join(input, 'product-b'));
  for (const [path, colour] of [['product-a/1.png', 80], ['product-a/2.png', 120], ['product-b/1.png', 140]] as const) {
    const data = new Uint8Array(64 * 64 * 4).fill(255);
    for (let y = 15; y < 45; y++) for (let x = 12; x < 40; x++) data.set([colour, 40, 60, 255], (y * 64 + x) * 4);
    await writeFile(join(input, path), encodeRgba8Png({ width: 64, height: 64, data }));
  }
  return { root, input };
}
const policy = { width: 80, height: 100, margin: 0.1 };
it('reports product sets, fixes offline, preserves originals and produces identical image and manifest bytes across reruns', async () => {
  const { root, input } = await fixture(), report = join(root, 'report');
  const original = await readFile(join(input, 'product-a/1.png'));
  expect(await reportCatalogue(input, report, policy)).toMatchObject({ images: 3, sets: 2, errors: 0 });
  const reportPath = join(report, 'report.json');
  const data = JSON.parse(await readFile(reportPath, 'utf8')) as { rows: { flags: unknown[] }[]; coverage: string[] };
  expect(data.rows.every(r => r.flags.length > 0)).toBe(true);
  expect(data.coverage.join(' ')).toContain('marketplace:batch');
  const first = join(root, 'first'), second = join(root, 'second');
  expect(await fixCatalogue(reportPath, first)).toMatchObject({ fixed: 3, withheld: 0 });
  await fixCatalogue(reportPath, second);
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
