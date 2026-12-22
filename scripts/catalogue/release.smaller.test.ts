import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMethodFile } from './methodCreate';
import type { ImageRow } from './report';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import { combineReleaseReport, combineReleaseTree, parseReleaseArgs, releaseSummaryText, releaseTreeSummaryText, runCatalogueRelease } from './release';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const prepared = (source: string, status: ImageRow['status'], reasons: string[] = []) => ({
  sourceImage: source, listingId: source, imageId: source, status, complete: true,
  approvedForRelease: status === 'prepared', sourceSha256: 'a'.repeat(64),
  outputs: status === 'prepared' ? [{ path: source, sha256: 'b'.repeat(64) }] : [],
  exceptions: reasons.map(reason => ({ reason, blocking: true })),
});
const method = (source: string, status: MethodRunRow['status'], failures: string[] = [], extra: Partial<MethodRunRow> = {}): MethodRunRow => ({
  source, status, failures, sourceSha256: 'a'.repeat(64), originalUnchanged: true,
  outputs: status === 'written' ? [{ path: source + '.png', sha256: 'c'.repeat(64), verified: true }] : [], ...extra,
});
const routed = (route: string) => ({ execution: { subjectAdmission: { route, classicalReason: null, attempts: [] } } });
const frame = { width: 2000, height: 2000 };

describe('release on a smaller frame', () => {
  it('says which rows were released on a smaller frame and counts them in the report and the summary', () => {
    const rows = [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held'), prepared('c.jpg', 'held'),
      prepared('d.jpg', 'held', ['qualification:enlargement']),
      prepared('e.jpg', 'held', ['enlargement(needs=1.98x,limit=1.50x)'])];
    const report = combineReleaseReport(rows, [
      method('b.jpg', 'written', [], { fallback: 'smaller-frame', outputWidth: 1200, outputHeight: 1200 }),
      // keep-size on the full frame: not enlarged, so the product shows smaller than the margin asks.
      method('c.jpg', 'written', [], { fallback: 'keep-size', outputWidth: 2000, outputHeight: 2000, outputFill: 0.534 }),
      method('e.jpg', 'written', [], { fallback: 'limited-enlargement', outputWidth: 2000, outputHeight: 2000, outputFill: 0.642 }),
      method('d.jpg', 'needs-check', ['source-enlargement-required']),
    ], undefined, [], undefined, frame);
    expect(report).toMatchObject({ count: 5, released: 4, held: 1, releasedSmaller: 3, exitCode: 2 });
    expect(report.rows[1]).toMatchObject({ status: 'released', route: 'method', outputs: [{ path: 'method/b.jpg.png' }],
      smaller: { width: 1200, height: 1200, note: 'released at 1200x1200, smaller than the 2000x2000 frame: source too small' } });
    expect(report.rows[2]?.smaller).toEqual({ width: 2000, height: 2000,
      note: 'released in the 2000x2000 frame at native scale, not enlarged (product spans 53% of it): source too small', fill: 0.534 });
    expect(report.rows[4]?.smaller).toEqual({ width: 2000, height: 2000,
      note: 'released in the 2000x2000 frame enlarged only to the limit (product spans 64% of it): source too small', fill: 0.642 });
    expect(report.rows[0]).not.toHaveProperty('smaller');
    expect(releaseSummaryText(report, '/r/report.json').split('\n')).toEqual([
      'Release complete: 4 of 5 photos released (3 released smaller: source too small), 1 held.',
      '  held 1: source-too-small', 'Report: /r/report.json (exit 2)']);
    const tree = combineReleaseTree([{ folder: '', report }, { folder: 'x', report }], []);
    expect(tree.releasedSmaller).toBe(6);
    expect(releaseTreeSummaryText(tree, '/r/t.json').split('\n')[0])
      .toBe('Release complete: 8 of 10 photos released in 2 folder(s) (6 released smaller: source too small), 2 held.');
  });
  it('keeps the summary line as before when nothing was released smaller', () => {
    const report = combineReleaseReport([prepared('a.jpg', 'prepared')], [], undefined, [], undefined, frame);
    expect(report.releasedSmaller).toBe(0);
    expect(releaseSummaryText(report, '/r').split('\n')[0]).toBe('Release complete: 1 of 1 photos released, 0 held.');
  });
  it('parses --no-smaller', () => {
    expect(parseReleaseArgs(['--in', 'a', '--out', 'b', '--no-smaller'])).toEqual({ input: resolve('a'), out: resolve('b'), noSmaller: true });
    expect(parseReleaseArgs(['--in', 'a', '--out', 'b'])).not.toHaveProperty('noSmaller');
    expect(() => parseReleaseArgs(['--in', 'a', '--out', 'b', '--no-smaller', '--no-smaller'])).toThrow();
  });
});

describe('release hold group precedence', () => {
  it('lists a too-small photo only under source-too-small and a busy room scene only under room-scene', () => {
    const rows = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'].map(source => prepared(source, 'held', ['segmentation']));
    const report = combineReleaseReport(rows, [
      method('a.jpg', 'needs-check', ['source-enlargement-required']),
      { ...method('b.jpg', 'needs-check', ['not-separated'], routed('busy-scene')), holdReason: 'room-scene:lifestyle-source' },
      // A candle on a radial vignette, mis-tagged a room scene: its route is not busy-scene, so it stays visible.
      { ...method('c.jpg', 'needs-check', ['not-separated'], routed('smooth-backdrop')), holdReason: 'room-scene:lifestyle-source' },
      method('d.jpg', 'needs-check', ['not-separated']),
    ], undefined, [], undefined, frame);
    expect(report.holdGroups).toEqual([
      { reason: 'not-separated', count: 2, photos: ['c.jpg', 'd.jpg'] },
      { reason: 'room-scene', count: 2, photos: ['b.jpg', 'c.jpg'] },
      { reason: 'segmentation', count: 2, photos: ['c.jpg', 'd.jpg'] },
      { reason: 'source-too-small', count: 1, photos: ['a.jpg'] },
    ]);
    // The rows keep every reason; only the grouping changed.
    expect(report.rows[0]?.reasons).toEqual(['segmentation', 'source-enlargement-required']);
    expect(report.rows[1]?.reasons).toEqual(['segmentation', 'room-scene:lifestyle-source', 'not-separated']);
  });
});

async function fixture() {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-smaller-test-')); roots.push(root);
  const input = join(root, 'input'); await mkdir(input);
  for (const name of ['a.jpg', 'b.jpg']) await writeFile(join(input, name), name);
  return { root, input, out: join(root, 'out') };
}

describe('release smaller-frame setting', () => {
  const prepare = async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held')];
  it('asks Method for a smaller frame by default, reports it against the Look frame, and saves the setting', async () => {
    const options = await fixture();
    const runMethod = vi.fn(async () => [method('b.jpg', 'written', [], { fallback: 'smaller-frame', outputWidth: 1000, outputHeight: 1000 })]);
    const report = await runCatalogueRelease(options, { prepare, method: runMethod });
    expect(runMethod).toHaveBeenCalledWith(expect.objectContaining({ allowSmaller: true, catalogueRelease: true }));
    // Two originals of unreadable size: the fallback Look keeps its 2000 px frame.
    expect(report.rows[1]?.smaller?.note).toBe('released at 1000x1000, smaller than the 2000x2000 frame: source too small');
    expect(JSON.parse(await readFile(join(options.out, 'release-run.json'), 'utf8'))).toHaveProperty('allowSmaller', true);
    await expect(runCatalogueRelease({ ...options, noSmaller: true }, { prepare, method: runMethod }))
      .rejects.toThrow('This --out was released with smaller frames; drop --no-smaller to resume it, or use a fresh --out.');
  });
  it('--no-smaller passes nothing new to Method and saves the run as before', async () => {
    const options = await fixture();
    const runMethod = vi.fn(async (_options: MethodRunOptions) => [method('b.jpg', 'needs-check', ['source-enlargement-required'])]);
    await runCatalogueRelease({ ...options, noSmaller: true }, { prepare, method: runMethod });
    expect(runMethod.mock.calls[0]![0]).not.toHaveProperty('allowSmaller');
    expect(JSON.parse(await readFile(join(options.out, 'release-run.json'), 'utf8'))).not.toHaveProperty('allowSmaller');
    await expect(runCatalogueRelease(options, { prepare, method: runMethod }))
      .rejects.toThrow('This --out was released without smaller frames; pass --no-smaller to resume it, or use a fresh --out.');
  });
});

describe('release enlargement limit', () => {
  it('gives Prepare the limit Method uses: the fallback Look, or the supplied one', async () => {
    const runMethod = async () => [];
    const prepare = async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'prepared')];
    const limit = async (out: string) => (JSON.parse(await readFile(join(out, 'spec.json'), 'utf8')) as { maxEnlargement?: number }).maxEnlargement;
    const fallback = await fixture();
    await runCatalogueRelease(fallback, { prepare, method: runMethod });
    expect(await limit(fallback.out)).toBe(1.5);
    const own = await fixture();
    const look = join(own.root, 'own.look.json');
    await createMethodFile({ file: look, name: 'Own', size: '1000x1000', removeLogo: true });
    await runCatalogueRelease({ ...own, look }, { prepare, method: runMethod });
    // A Look that names no limit runs at Method's default.
    expect(await limit(own.out)).toBe(1.25);
  });
  it('never offers the paid outline a photo Prepare held only for its enlargement', async () => {
    const options = await fixture();
    const outline = vi.fn(async (_options: { rows: readonly MethodRunRow[] }) => ({ admittedSources: [], mattes: '', summary: {
      model: 'm', revision: 'r', eligible: 0, sent: 0, admitted: 0, refused: 0, failed: 0, cached: 0, notSent: 0, photos: [],
      spend: { capMicros: 1, reservePerPhotoMicros: 1, thisRunMicros: 0, ledgerMicros: 0 } } }));
    await runCatalogueRelease({ ...options, paidOutlineCapMicros: 1_000_000 }, { outline,
      prepare: async () => [prepared('a.jpg', 'held', ['enlargement(needs=1.98x,limit=1.50x)']),
        prepared('b.jpg', 'held', ['segmentation:fail', 'enlargement(needs=1.98x,limit=1.50x)'])],
      method: async () => [method('a.jpg', 'needs-check', ['not-separated']), method('b.jpg', 'needs-check', ['not-separated'])] });
    expect(outline.mock.calls[0]![0].rows.map(row => row.source)).toEqual(['b.jpg']);
  });
});
