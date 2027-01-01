import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMethodFile } from './methodCreate';
import { runCatalogueRelease } from './release';
import { bandedPhoto, releaseAndReview, removeRoots, roots } from './release.enlargement.testFixture';

afterEach(removeRoots);

describe('a product past the enlargement limit, in the less common releases', () => {
  it('releases the full-size picture for review with --no-smaller and a keep-size Look', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/enlargement-more-nosmaller-'));
    roots.push(root);
    const input = join(root, 'in'), look = join(root, 'keep.look.json');
    await mkdir(input);
    await writeFile(join(input, 'a.png'), bandedPhoto(1000, 560).png);
    await createMethodFile({ file: look, name: 'KeepSize', size: '1000x1000', margin: '0.075', removeLogo: true, whenTooSmall: 'keep-size', keepSizeMinFill: '0.5' } as never);
    const report = await runCatalogueRelease({ input, out: join(root, 'out'), look, noSmaller: true, concurrency: 1, jobs: 1 });
    const row = report.rows[0]!;
    expect(row.status).toBe('released');
    expect(row.overEnlarged ?? row.smaller).toBeDefined();
    expect(report.releasedForReview).toBe(1);
  }, 180_000);

  it('asks for a review when the frame is cut to the size of the product', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/enlargement-more-1x-cut-'));
    roots.push(root);
    const input = join(root, 'in'), look = join(root, 'one.look.json');
    await mkdir(input);
    await writeFile(join(input, 'a.png'), bandedPhoto(1600, 820).png);
    await createMethodFile({ file: look, name: 'OneX', size: '1600x1600', margin: '0.075', maxEnlargement: '1', removeLogo: true } as never);
    const report = await runCatalogueRelease({ input, out: join(root, 'out'), look, concurrency: 1, jobs: 1 });
    const row = report.rows[0]!;
    expect(row.status).toBe('released');
    expect(row.smaller).toMatchObject({ width: 1000, height: 1000, review: true });
    expect(report.releasedForReview).toBe(1);
  }, 180_000);

  it('marks a --baseline product enlarged 4.25x', async () => {
    const { row, forReview, summary, sheet } = await releaseAndReview(bandedPhoto(1000, 200).png, { baseline: 0.9 });
    expect(row).toMatchObject({ status: 'released', route: 'prepare', overEnlarged: { review: true } });
    expect(forReview).toBe(1);
    expect(summary).toContain('1 of them to review for size');
    expect(sheet).toMatchObject({ status: 'review', reasons: [row.overEnlarged!.note] });
  }, 180_000);
});
