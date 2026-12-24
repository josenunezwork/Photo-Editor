import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { formatCataloguePackageSummary, packageCatalogueRelease } from './cataloguePackage';
import { hash } from './identity';
import { combineReleaseReport } from './release';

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
  return { root, out };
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
