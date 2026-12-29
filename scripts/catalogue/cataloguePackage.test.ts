import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { formatCataloguePackageSummary, packageCatalogueRelease, parseCataloguePackageArgs } from './cataloguePackage';
import { hash } from './identity';
import { combineReleaseReport, runCatalogueRelease } from './release';
import { batchLock } from './batchJournal';
import { RELEASE_DECISIONS, RELEASE_DECISIONS_SCHEMA } from './releaseDecisions';
import { releasedToLook, releaseReady, releaseReadyLines } from './releaseReady';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

const picture = (shade: number) => encodeRgba8Png({ width: 8, height: 8, data: new Uint8Array(256).fill(shade) });

/** A finished release folder with one drawn picture per row. */
async function release(rows: (Record<string, unknown> & { source: string; status: string })[]) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/catalogue-package-')); roots.push(root);
  const out = join(root, 'release');
  await mkdir(join(out, 'method'), { recursive: true });
  const written = [];
  for (const [index, row] of rows.entries()) {
    const bytes = picture(40 + index), path = `method/${index}.png`;
    await writeFile(join(out, path), bytes);
    const outputs = [{ path, sha256: hash(bytes) }];
    written.push({ route: row.status === 'released' ? 'method' : null, reasons: [], sourceSha256: 'a'.repeat(64),
      outputs: row.status === 'released' ? outputs : [], ...(row.status === 'held' ? { draft: { stage: 'method', outputs } } : {}), ...row });
  }
  await writeFile(join(out, 'report.json'), JSON.stringify({ schema: 'catalogue-release-v1', complete: true, skippedPhotos: 0, rows: written }));
  return { root, out, rows: written };
}

it('leaves out every picture still marked for review, and says which and why', async () => {
  const { root, out } = await release([
    { source: 'plain.jpg', status: 'released' },
    { source: 'small.jpg', status: 'released', smaller: { width: 8, height: 8, note: 'spans 43%', review: true } },
    { source: 'frame.jpg', status: 'released', smaller: { width: 8, height: 8, note: 'smaller frame' } },
    { source: 'soft.jpg', status: 'released', overEnlarged: { note: 'enlarged 4x', review: true } },
    { source: 'logo.jpg', status: 'released', advisory: 'logo kept: removal unsafe' },
    { source: 'held.jpg', status: 'held', reasons: ['not-separated'] },
  ]);
  const result = await packageCatalogueRelease({ release: out, dir: join(root, 'package') });
  expect(result.files.map(file => file.name)).toEqual(['plain.png', 'frame.png']);
  await expect(stat(join(root, 'package', 'small.png'))).rejects.toThrow();
  expect(result).toMatchObject({ exitCode: 2, packagedPhotos: 2 });
  expect(result.leftOut.map(item => [item.source, item.why])).toEqual([
    ['small.jpg', 'needs-review'], ['soft.jpg', 'needs-review'], ['logo.jpg', 'needs-review'], ['held.jpg', 'held']]);
  for (const name of ['small.jpg', 'soft.jpg', 'logo.jpg', 'held.jpg']) expect(formatCataloguePackageSummary(result)).toContain(name);
  expect(await readFile(join(root, 'package', 'plain.png'))).toEqual(Buffer.from(picture(40)));
});

it('says the number of photos that is packed, before and after a person has answered', async () => {
  const { root, out, rows } = await release([
    { source: 'plain.jpg', status: 'released' }, { source: 'bad.jpg', status: 'released' },
    { source: 'logo.jpg', status: 'released', advisory: 'logo-uncertain' }, { source: 'soft.jpg', status: 'released', overEnlarged: { note: 'enlarged 4x' } },
    { source: 'good.jpg', status: 'held', reasons: ['not-separated'] }, { source: 'held.jpg', status: 'held', reasons: ['not-separated'] },
  ].map((row, index) => ({ ...row, sourceSha256: String(index).repeat(64) })));
  const typed = rows as unknown as Parameters<typeof releaseReady>[1][number]['rows'];
  const report = { complete: true, released: 4, held: 2, releasedToLook: releasedToLook(typed) };
  const packed = async (name: string) => (await packageCatalogueRelease({ release: out, dir: join(root, name) })).packagedPhotos;
  expect(await releaseReady(out, [{ folder: '', path: out, rows: typed }])).toBeUndefined();
  expect(releaseReadyLines(report, out)[0]).toContain(`  ${await packed('first')} ready for catalogue:package, 2 released but left out`);
  const answer = (index: number, decision: 'accept' | 'reject') => ({ source: rows[index]!.source, sourceSha256: rows[index]!.sourceSha256,
    pictures: [hash(picture(40 + index))], decision, decidedAt: '2026-12-29T00:00:00.000Z' });
  await writeFile(join(out, RELEASE_DECISIONS), JSON.stringify({ schema: RELEASE_DECISIONS_SCHEMA, decisions: [answer(1, 'reject'), answer(2, 'accept'), answer(4, 'accept')] }));
  const ready = await releaseReady(out, [{ folder: '', path: out, rows: typed }]);
  expect(ready).toEqual({ ready: await packed('second'), toLook: 1, accepted: 1, rejected: 1 });
});

it('refuses a release that another run holds before it reads a photo', async () => {
  const { root, out } = await release([{ source: 'plain.jpg', status: 'released' }]);
  const unlock = await batchLock(out);
  try { await expect(runCatalogueRelease({ input: join(root, 'not-read'), out })).rejects.toThrow('locked by another run'); } finally { await unlock(); }
});

it('reports the finished draft of a held photo from the last stage that made one, never as a released output', () => {
  const sha = (letter: string) => letter.repeat(64);
  const prepared = (source: string, outputs: boolean) => ({ sourceImage: source, listingId: source, imageId: source, status: 'held' as const, complete: true,
    approvedForRelease: false, sourceSha256: sha('a'), outputs: outputs ? [{ path: 'candidates/' + source, sha256: sha('b') }] : [],
    exceptions: [{ reason: 'segmentation:fail', blocking: true }] });
  const method = (source: string, outputs: boolean) => ({ source, status: 'needs-check' as const, failures: ['background-residual'], sourceSha256: sha('a'),
    originalUnchanged: true, outputs: outputs ? [{ path: `needs-check/${source}-image.png`, sha256: sha('c'), verified: true as const }] : [] });
  const { rows } = combineReleaseReport([prepared('a.jpg', true), prepared('b.jpg', true), prepared('c.jpg', false)],
    [method('a.jpg', false), method('b.jpg', true), method('c.jpg', false)]);
  expect(rows.map(row => [row.status, row.outputs.length, row.draft?.stage, row.draft?.outputs[0]])).toEqual([
    ['held', 0, 'prepare', { path: 'prepared/candidates/a.jpg', sha256: sha('b') }],
    ['held', 0, 'method', { path: 'method/needs-check/b.jpg-image.png', sha256: sha('c') }],
    ['held', 0, undefined, undefined]]);
});

const SHOP = 'Handle,Title,Variant SKU,Image Src,Image Position\r\nmug,Mug,M-1,https://old.example/f/mug-1.jpg,1\r\nvase,Vase,V-1,,\r\n';

it('puts a photo on the product that its --sku-map name says, in the order of the numbers', async () => {
  const { root, out } = await release(['IMG_9.jpg', 'IMG_4.jpg', 'mug-1.jpg', 'IMG_1.jpg'].map(source => ({ source, status: 'released' })));
  await writeFile(join(root, 'shop.csv'), SHOP);
  await writeFile(join(root, 'names.json'), JSON.stringify({ 'IMG_9.jpg': 'V-1', 'IMG_4.jpg': 'V-1-3', 'mug-1.jpg': 'V-1-2', 'IMG_1.jpg': 'mug-2' }));
  const { exitCode } = await packageCatalogueRelease({ release: out, dir: join(root, 'package'), skuMap: join(root, 'names.json'),
    shopList: { file: join(root, 'new.csv'), products: join(root, 'shop.csv'), pictureAddress: 'https://shop.example/f/' } });
  expect(exitCode).toBe(0);
  const rows = (await readFile(join(root, 'new.csv'), 'utf8')).trim().split('\r\n').slice(1).map(row => row.split(','));
  expect(rows.map(row => [row[0], row[3]!.split('/').pop()])).toEqual([
    ['mug', 'mug-1.jpg'], ['mug', 'mug-2.png'], ['vase', 'V-1.png'], ['vase', 'V-1-2.png'], ['vase', 'V-1-3.png']]);
});

it('refuses a shop list before it writes anything: a file that exists, two pictures of one name, nothing that fits', async () => {
  const { root, out } = await release(['a/vase.jpg', 'b/vase.jpg', 'other.jpg'].map(source => ({ source, status: 'released' })));
  const dir = join(root, 'package'), mine = join(root, 'mine.csv'), file = join(root, 'new.csv'), products = join(root, 'shop.csv');
  await writeFile(products, SHOP);
  await writeFile(mine, 'mine');
  await expect(packageCatalogueRelease({ release: out, dir, shopList: { file: mine, products } })).rejects.toThrow('never overwritten');
  expect(await readFile(mine, 'utf8')).toBe('mine');
  await expect(packageCatalogueRelease({ release: out, dir, shopList: { file, products } })).rejects.toThrow('"a/vase.png", "b/vase.png"');
  await writeFile(products, 'Handle,Title\nhat,Hat\n');
  await expect(packageCatalogueRelease({ release: out, dir, shopList: { file, products } })).rejects.toThrow('No picture can go into the shop list');
  for (const path of [dir, file]) await expect(stat(path)).rejects.toThrow('ENOENT');
  expect(() => parseCataloguePackageArgs(['--release', out, '--dir', dir, '--shop-list', file])).toThrow('go together');
});
