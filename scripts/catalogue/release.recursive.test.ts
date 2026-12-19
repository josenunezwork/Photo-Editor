import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Options } from './args';
import type { MethodRunRow } from './methodRun';
import { batchLock } from './batchJournal';
import { parseReleaseArgs, planCatalogueRelease, RELEASE_TREE_REPORT, releaseTreeSummaryText, runCatalogueRelease } from './release';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

async function tree(files: readonly string[]) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-tree-test-')); roots.push(root);
  const input = join(root, 'input');
  for (const file of files) {
    await mkdir(join(input, file, '..'), { recursive: true });
    await writeFile(join(input, file), file);
  }
  return { input, out: join(root, 'out') };
}

/** A Prepare stand-in that releases every original its listings name, so each folder run is complete. */
const prepareAll = vi.fn(async (options: Options) => {
  const { listings } = JSON.parse(await readFile(options.listings, 'utf8')) as { listings: { images: { path: string }[] }[] };
  return listings.map(listing => listing.images[0]!.path).map(source => ({ sourceImage: source, listingId: source, imageId: source,
    status: 'prepared' as const, complete: true, approvedForRelease: true, sourceSha256: 'a'.repeat(64),
    outputs: [{ path: source, sha256: 'b'.repeat(64) }], exceptions: [] }));
});

describe('catalogue release --recursive', () => {
  it('admits WebP, HEIC and .jpe originals in a flat release and still lists AVIF and TIFF', async () => {
    const options = await tree(['a.jpg', 'b.webp', 'c.WEBP', 'd.jpe', 'e.heic', 'e2.HEIF', 'f.avif', 'g.tif']);
    const plan = await planCatalogueRelease({ ...options, dryRun: true, jobs: 1, concurrency: 1 });
    expect(plan).toMatchObject({ count: 6, skipped: ['f.avif', 'g.tif'].map(source => ({ source, reason: 'unsupported-format', photo: true })) });
    const report = await runCatalogueRelease({ ...options, jobs: 1, concurrency: 1 }, { prepare: prepareAll, method: vi.fn() });
    expect(report).toMatchObject({ count: 6, released: 6, skippedPhotos: 2, exitCode: 2 });
    expect(report.rows.map(row => row.source)).toEqual(['a.jpg', 'b.webp', 'c.WEBP', 'd.jpe', 'e.heic', 'e2.HEIF']);
  });

  it('hands originals Prepare cannot read (WebP, HEIC, .jpe) straight to Method, which decodes them', async () => {
    const options = await tree(['a.jpg', 'b.webp', 'c.jpe', 'd.heic']);
    // Prepare's own refusal for anything but .png/.jpg/.jpeg: an error row, never a hold.
    const prepare = vi.fn(async () => ['a.jpg', 'b.webp', 'c.jpe', 'd.heic'].map(source => ({ sourceImage: source, listingId: source, imageId: source,
      status: source === 'a.jpg' ? 'prepared' as const : 'error' as const, complete: true, approvedForRelease: source === 'a.jpg',
      sourceSha256: 'a'.repeat(64), outputs: source === 'a.jpg' ? [{ path: source, sha256: 'b'.repeat(64) }] : [],
      exceptions: source === 'a.jpg' ? [] : [{ reason: 'unsupported-extension', blocking: true }] })));
    const method = vi.fn(async ({ sources }: { sources?: readonly string[] }): Promise<MethodRunRow[]> => (sources ?? []).map(source => ({ source, status: 'written' as const,
      failures: [], sourceSha256: 'a'.repeat(64), originalUnchanged: true, outputs: [{ path: source + '-result.png', sha256: 'c'.repeat(64), verified: true as const }] })));
    const report = await runCatalogueRelease({ ...options, jobs: 1, concurrency: 1 }, { prepare, method });
    expect(method).toHaveBeenCalledOnce();
    expect(method.mock.calls[0]![0].sources).toEqual(['b.webp', 'c.jpe', 'd.heic']);
    expect(report).toMatchObject({ count: 4, released: 4, held: 0, exitCode: 0 });
    expect(report.rows.map(row => [row.source, row.route])).toEqual([['a.jpg', 'prepare'], ['b.webp', 'method'], ['c.jpe', 'method'], ['d.heic', 'method']]);
    // A Method hold names Method's reason only, not Prepare's format refusal.
    method.mockImplementationOnce(async ({ sources }) => (sources ?? []).map(source => ({ source, status: 'needs-check' as const,
      failures: ['not-separated'], sourceSha256: 'a'.repeat(64), originalUnchanged: true, outputs: [] })));
    const held = await runCatalogueRelease({ ...(await tree(['a.jpg', 'b.webp', 'c.jpe', 'd.heic'])), jobs: 1, concurrency: 1 }, { prepare, method });
    expect(held.rows.slice(1).map(row => row.reasons)).toEqual([['not-separated'], ['not-separated'], ['not-separated']]);
    expect(held.holdGroups.map(group => group.reason)).not.toContain('unsupported-extension');
  });

  it('releases each folder into the same relative folder, lists unreadable entries once and resumes', async () => {
    const options = await tree(['a.jpg', 'sub/b.webp', 'sub/deep/c.png', 'sub/deep/d.avif', 'only-avif/e.avif']);
    const run = { ...options, recursive: true as const, jobs: 1, concurrency: 1 };
    const plan = await planCatalogueRelease({ ...run, dryRun: true });
    expect(plan).toMatchObject({ recursive: true, count: 3, folders: [{ folder: '.', count: 1 }, { folder: 'sub', count: 1 }, { folder: 'sub/deep', count: 1 }] });
    await expect(readdir(options.out)).rejects.toThrow();

    const report = await runCatalogueRelease(run, { prepare: prepareAll, method: vi.fn() });
    const skipped = ['only-avif/e.avif', 'sub/deep/d.avif'].map(source => ({ source, reason: 'unsupported-format', photo: true }));
    expect(report).toMatchObject({ schema: 'catalogue-release-tree-v1', complete: true, count: 3, released: 3, held: 0, skippedPhotos: 2, exitCode: 2, skipped });
    expect(report.folders).toEqual([
      { folder: '.', report: 'report.json', count: 1, released: 1, held: 0, exitCode: 0 },
      { folder: 'sub', report: 'sub/report.json', count: 1, released: 1, held: 0, exitCode: 0 },
      { folder: 'sub/deep', report: 'sub/deep/report.json', count: 1, released: 1, held: 0, exitCode: 2 },
    ]);
    const deep = JSON.parse(await readFile(join(options.out, 'sub/deep/report.json'), 'utf8')) as { rows: { source: string }[]; skipped: unknown };
    expect(deep.rows.map(row => row.source)).toEqual(['c.png']);
    expect(deep.skipped).toEqual([{ source: 'd.avif', reason: 'unsupported-format', photo: true }]);
    expect(JSON.parse(await readFile(join(options.out, RELEASE_TREE_REPORT), 'utf8'))).toEqual(JSON.parse(JSON.stringify(report)));
    // One canvas for the whole tree: every folder's Look has the same size.
    const sizes = await Promise.all(['', 'sub', 'sub/deep'].map(async folder =>
      JSON.parse(await readFile(join(options.out, folder, 'spec.json'), 'utf8')).sizes));
    expect(new Set(sizes.map(size => JSON.stringify(size))).size).toBe(1);

    // The root run's output folder holds the nested runs; a rerun resumes instead of refusing them.
    expect(await runCatalogueRelease(run, { prepare: prepareAll, method: vi.fn() })).toEqual(report);
    expect(releaseTreeSummaryText(report, '/r/' + RELEASE_TREE_REPORT).split('\n')).toEqual([
      'Release complete: 3 of 3 photos released in 3 folder(s), 0 held, 2 not read.',
      '  not read: only-avif/e.avif (unsupported-format)', '  not read: sub/deep/d.avif (unsupported-format)',
      'Report: /r/release-tree.json (exit 2)']);
  });

  it('the flag parses, refuses --paid-outline, and a flat release still lists subfolders as not read', async () => {
    expect(parseReleaseArgs(['--in', '/tmp/a', '--out', '/tmp/b', '--recursive'])).toMatchObject({ recursive: true });
    expect(() => parseReleaseArgs(['--in', '/tmp/a', '--out', '/tmp/b', '--recursive', '--paid-outline', '--spend-cap', '1'])).toThrow(/--recursive/u);
    const options = await tree(['a.jpg', 'sub/b.jpg']);
    expect(await planCatalogueRelease({ ...options, dryRun: true, jobs: 1, concurrency: 1 }))
      .toMatchObject({ count: 1, skipped: [{ source: 'sub/', reason: 'subfolder-not-read', photo: true }] });
    await expect(planCatalogueRelease({ ...(await tree(['sub/x.avif'])), recursive: true, dryRun: true })).rejects.toThrow(/PNG, JPEG, WebP or HEIC/u);
  });

  it('logs folder progress, writes an incomplete release-tree.json on folder startup error, and refuses stage-dir collisions', async () => {
    // Stage-dir collisions when root holds originals alongside prepared/, method/, or outline/
    for (const stageDir of ['prepared', 'method', 'outline']) {
      const collision = await tree(['root.jpg', `${stageDir}/item.jpg`]);
      await expect(planCatalogueRelease({ ...collision, recursive: true, dryRun: true })).rejects.toThrow(new RegExp(stageDir, 'u'));
      await expect(runCatalogueRelease({ ...collision, recursive: true }, { prepare: prepareAll, method: vi.fn() })).rejects.toThrow(new RegExp(stageDir, 'u'));
      await expect(readdir(collision.out)).rejects.toThrow();
    }

    // Folder progress and crash-safe release-tree.json when a later folder throws before running
    const options = await tree(['a/one.jpg', 'b/two.jpg']);
    const run = { ...options, recursive: true as const, jobs: 1, concurrency: 1 };
    const plan = await planCatalogueRelease({ ...run, dryRun: true });
    expect(plan).toMatchObject({
      recursive: true, count: 2, skippedPhotos: 0, exitCode: 0,
      frame: { width: 2000, height: 2000 },
      look: { background: '#ffffff', margin: 0.075, shadow: 'keep', allowSmaller: true },
    });

    await mkdir(join(options.out, 'b'), { recursive: true });
    const unlock = await batchLock(join(options.out, 'b'));
    const stderr: string[] = [];
    const errSpy = vi.spyOn(console, 'error').mockImplementation((line: string) => { stderr.push(line); });
    try {
      const report = await runCatalogueRelease(run, { prepare: prepareAll, method: vi.fn() });
      expect(stderr).toContain('Folder [1/2]: a (1 photos)');
      expect(stderr).toContain('Folder [2/2]: b (1 photos)');
      expect(report).toMatchObject({ schema: 'catalogue-release-tree-v1', complete: false, exitCode: 1, count: 1, released: 1, held: 0 });
      expect(report.folders).toEqual([
        { folder: 'a', report: 'a/report.json', count: 1, released: 1, held: 0, exitCode: 0 },
        expect.objectContaining({ folder: 'b', report: 'b/report.json', count: 0, exitCode: 1, error: expect.stringMatching(/locked/u) }),
      ]);
      const savedTree = JSON.parse(await readFile(join(options.out, RELEASE_TREE_REPORT), 'utf8'));
      expect(savedTree).toEqual(JSON.parse(JSON.stringify(report)));
    } finally {
      errSpy.mockRestore();
      await unlock();
    }
  });
});
