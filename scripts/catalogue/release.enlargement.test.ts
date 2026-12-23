import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImageRow } from './report';
import type { MethodRunRow } from './methodRun';
import { combineReleaseReport, combineReleaseTree, releaseSummaryText, releaseTreeSummaryText, runCatalogueRelease } from './release';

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
const frame = { width: 2000, height: 2000, fill: 0.85 };

async function fixture() {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-enlargement-test-')); roots.push(root);
  const input = join(root, 'input'); await mkdir(input);
  for (const name of ['a.jpg', 'b.jpg']) await writeFile(join(input, name), name);
  return { root, input, out: join(root, 'out') };
}

describe('release enlargement limit', () => {
  const past = (source: string, others: string[] = []) => ({ ...prepared(source, 'held', [...others, 'enlargement(needs=1.98x,limit=1.50x)']),
    outputs: [{ path: 'candidates/' + source, sha256: 'd'.repeat(64) }] });
  it("releases Prepare's picture for review when Method cannot finish the photo, whatever stopped it", async () => {
    const rows = [past('a.jpg'), past('b.jpg'), past('c.jpg', ['segmentation:fail'])];
    const report = combineReleaseReport(rows, [method('a.jpg', 'needs-check', ['not-separated']), method('b.jpg', 'written'),
      method('c.jpg', 'needs-check', ['not-separated'])], undefined, [], undefined, frame);
    expect(report).toMatchObject({ released: 2, held: 1, releasedOverEnlarged: 1, releasedForReview: 1 });
    expect(report.rows[0]).toMatchObject({ status: 'released', route: 'prepare', outputs: [{ path: 'prepared/candidates/a.jpg' }], reasons: [],
      overEnlarged: { review: true } });
    expect(report.rows[1]).toMatchObject({ status: 'released', route: 'method' });
    expect(report.rows[1]).not.toHaveProperty('overEnlarged');
    // Held by Prepare for another reason as well: that hold stands.
    expect(report.rows[2]).toMatchObject({ status: 'held', outputs: [] });
    // Method never ran: Prepare's picture still stands, as it did before the limit.
    expect(combineReleaseReport([past('a.jpg')], [], 'stopped', [], undefined, frame).rows[0]).toMatchObject({ status: 'released', route: 'prepare' });
    const person = combineReleaseReport([past('a.jpg')], [method('a.jpg', 'needs-check', ['not-separated'])], undefined, [], undefined, frame,
      new Map([['a.jpg', { verdict: 'person' as const }]]));
    expect(person.rows[0]).toMatchObject({ status: 'held', outputs: [] });
  });
  it('marks a released picture from its own scale and fill, whichever stage made it', () => {
    const rules = { ...frame, limit: 1.5 };
    const marketplace = (scale: number, fillLongest: number) => ({ marketplace: { canvasChoice: { width: 2000, height: 2000, scale }, metrics: { fillLongest } } }) as never as { marketplace: ImageRow['marketplace'] };
    const made = (scale: number, fill: number) => ({ execution: { derived: { transform: { scale, canvas: { width: 2000, height: 2000 }, placedBox: { left: 0, right: 100, top: 0, bottom: fill * 2000 } } } } });
    const report = combineReleaseReport([
      { ...prepared('a.jpg', 'prepared'), ...marketplace(4.25, 0.85) }, { ...prepared('b.jpg', 'prepared'), ...marketplace(1.5, 0.849) },
      prepared('c.jpg', 'held', ['segmentation:fail']), prepared('d.jpg', 'held', ['segmentation:fail']), prepared('e.jpg', 'held', ['segmentation:fail']),
      prepared('f.jpg', 'held', ['segmentation:fail']),
    ], [method('c.jpg', 'written', [], { ...made(1, 0.55), keptOwnSize: true, outputFill: 0.55 }), method('d.jpg', 'written', [], made(1.2, 0.7)),
      method('e.jpg', 'written', [], made(1.2, 0.85)), method('f.jpg', 'written', [], made(1.8, 0.85))], undefined, [], undefined, rules);
    expect(report.rows.map(row => [row.source, row.smaller && 'smaller', row.overEnlarged && 'enlarged', row.smaller?.review ?? row.overEnlarged?.review])).toEqual([
      ['a.jpg', undefined, 'enlarged', true], ['b.jpg', undefined, undefined, undefined], ['c.jpg', 'smaller', undefined, true],
      ['d.jpg', 'smaller', undefined, true], ['e.jpg', undefined, undefined, undefined], ['f.jpg', undefined, 'enlarged', true]]);
    expect(report).toMatchObject({ released: 6, releasedSmaller: 2, releasedOverEnlarged: 2, releasedForReview: 4 });
  });
  it('does not blame the source for a product shown smaller to clear a corner logo, or claim an enlargement that did not happen', () => {
    const made = (scale: number, extra: Partial<MethodRunRow> = {}) => ({ ...extra, execution: { derived: { transform: { scale, canvas: { width: 2000, height: 2000 }, placedBox: { left: 0, right: 100, top: 0, bottom: 1400 } } } } });
    const release = (extra: Partial<MethodRunRow>) => combineReleaseReport([prepared('a.jpg', 'held', ['segmentation:fail'])], [method('a.jpg', 'written', [], extra)], undefined, [], undefined, { ...frame, limit: 1.5 });
    const logo = release(made(1.2));
    expect(logo.rows[0]!.smaller!.note).not.toContain('source too small');
    expect(releaseSummaryText(logo, 'r')).not.toContain('source too small');
    expect(releaseTreeSummaryText(combineReleaseTree([{ folder: 'x', report: logo }], []), 'r')).not.toContain('source too small');
    // A product cut at one edge can stay at native scale although Method was asked to enlarge it to the limit.
    expect(release(made(1, { fallback: 'limited-enlargement' })).rows[0]!.smaller!.note).toContain('at native scale');
    expect(release(made(1.5, { fallback: 'limited-enlargement' })).rows[0]!.smaller!.note).toContain('enlarged only to the limit');
  });
  it('checks every folder of a recursive release before starting one, and says why an older one cannot resume', async () => {
    const { root } = await fixture();
    const input = join(root, 'tree'), out = join(root, 'tree-out');
    const add = async (name: string) => { await mkdir(join(input, name), { recursive: true }); await writeFile(join(input, name, 'x.jpg'), name); };
    const ports = { prepare: vi.fn(async () => [prepared('x.jpg', 'prepared')]), method: async () => [] };
    await add('b');
    await runCatalogueRelease({ input, out, recursive: true }, ports);
    const file = join(out, 'b', 'release-run.json'), saved = JSON.parse(await readFile(file, 'utf8'));
    delete saved.spec.maxEnlargement;
    await writeFile(file, JSON.stringify(saved));
    await add('a');
    ports.prepare.mockClear();
    await expect(runCatalogueRelease({ input, out, recursive: true }, ports)).rejects.toThrow(/^Folder b: This --out was started by an older version .*new, empty --out.*No folder was started\.$/u);
    expect(ports.prepare).not.toHaveBeenCalled();
    expect((await readdir(out)).sort()).toEqual(['b', 'release-tree.json']);
  });
  it('never offers the paid outline a photo Prepare held only for its enlargement', async () => {
    const options = await fixture();
    const outline = vi.fn(async (_options: { rows: readonly MethodRunRow[] }) => ({ admittedSources: [], mattes: '', summary: {
      model: 'm', revision: 'r', eligible: 0, sent: 0, admitted: 0, refused: 0, failed: 0, cached: 0, notSent: 0, photos: [],
      spend: { capMicros: 1, reservePerPhotoMicros: 1, thisRunMicros: 0, ledgerMicros: 0 } } }));
    await runCatalogueRelease({ ...options, paidOutlineCapMicros: 1_000_000 }, { outline,
      prepare: async () => [past('a.jpg'), past('b.jpg', ['segmentation:fail'])],
      method: async () => [method('a.jpg', 'needs-check', ['not-separated']), method('b.jpg', 'needs-check', ['not-separated'])] });
    expect(outline.mock.calls[0]![0].rows.map(row => row.source)).toEqual(['b.jpg']);
  });
});
