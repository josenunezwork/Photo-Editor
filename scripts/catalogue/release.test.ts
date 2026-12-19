import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImageRow } from './report';
import type { MethodRunRow } from './methodRun';
import { combineReleaseReport, heldReleaseSources, type ReleaseSkipped, methodProgressLine, parseReleaseArgs, releaseSummaryText, planCatalogueRelease, releaseWorkers, runCatalogueRelease } from './release';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const prepared = (source: string, status: ImageRow['status'], reasons: string[] = []) => ({
  sourceImage: source, listingId: source, imageId: source, status, complete: true,
  approvedForRelease: status === 'prepared', sourceSha256: 'a'.repeat(64),
  outputs: status === 'prepared' ? [{ path: source, sha256: 'b'.repeat(64) }] : [],
  exceptions: reasons.map(reason => ({ reason, blocking: true })),
});
const method = (source: string, status: MethodRunRow['status'], failures: string[] = [], execution?: unknown): MethodRunRow => ({
  source, status, failures, execution, sourceSha256: 'a'.repeat(64), originalUnchanged: true,
  outputs: status === 'written' ? [{ path: source + '.png', sha256: 'c'.repeat(64), verified: true }] : [],
});

describe('catalogue release handoff and report', () => {
  it('passes only unique held originals, excluding already released sources and errors', () => {
    const rows = [prepared('a.jpg', 'prepared'), prepared('./a.jpg', 'held'), prepared('b.jpg', 'held'),
      prepared('b.jpg', 'held'), prepared('c.jpg', 'error')];
    expect(heldReleaseSources(rows)).toEqual(['b.jpg']);
    expect(() => heldReleaseSources([{ ...rows[0]!, complete: false }])).toThrow('completed');
  });
  it('counts each photo once, retains reasons and distinguishes native logo fallback from holds', () => {
    const rows = [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held', ['mark']),
      prepared('c.jpg', 'held', ['segmentation']), prepared('d.jpg', 'held', ['enlargement']), prepared('e.jpg', 'error')];
    const report = combineReleaseReport(rows, [method('b.jpg', 'written', [], { catalogueLogo: { status: 'kept-unsafe' } }),
      { ...method('c.jpg', 'needs-check', ['not-separated']), holdReason: 'room-scene:lifestyle-source' },
      method('d.jpg', 'needs-check', ['source-enlargement-required'])]);
    expect(report).toMatchObject({ count: 5, released: 2, held: 3, logoKeptUnsafe: 1, exitCode: 2 });
    expect(report.holdGroups.find(group => group.reason === 'room-scene')?.photos).toEqual(['c.jpg']);
    expect(report.holdGroups.find(group => group.reason === 'source-too-small')?.photos).toEqual(['d.jpg']);
    expect(report.rows[1]).toMatchObject({ route: 'method', advisory: 'logo kept: removal unsafe', outputs: [{ path: 'method/b.jpg.png' }] });
    expect(report.rows[4]?.reasons).toContain('prepare:error');
    expect(combineReleaseReport([rows[0]!], []).exitCode).toBe(0);
  });
  it('drops stack lines so a resumed run on another dev-server port reports the same reason', () => {
    const at = (port: number) => [prepared('a.jpg', 'held', [`Unable to decode image.\n    at img.onerror (http://127.0.0.1:${port}/open.ts:1:2)`])];
    const first = combineReleaseReport(at(5173), [method('a.jpg', 'needs-check', ['x'])]);
    expect(combineReleaseReport(at(5175), [method('a.jpg', 'needs-check', ['x'])])).toEqual(first);
    expect(first.rows[0]?.reasons).toEqual(['Unable to decode image.', 'x']);
  });
  it('groups undecodable originals once, without the browser wrapper text', () => {
    const rows = [prepared('a.jpg', 'error', ['page.evaluate: Error: Unable to decode image "source.jpg".\n    at img']),
      prepared('b.png', 'error', ['page.evaluate: Error: Unable to decode image "source.png".']),
      prepared('c.jpg', 'error', ['page.evaluate: Error: The source image could not be decoded.'])];
    const report = combineReleaseReport(rows, []);
    expect(report.holdGroups).toContainEqual({ reason: 'source-unreadable', count: 3, photos: ['a.jpg', 'b.png', 'c.jpg'] });
    expect(report.rows[0]?.reasons).toContain('Unable to decode image "source.jpg".');
  });
  it('summarises the outcome in a few terminal lines, largest hold group first', () => {
    const report = combineReleaseReport([prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held', ['x']), prepared('c.jpg', 'held', ['y']),
      prepared('d.jpg', 'held', ['y'])], [method('b.jpg', 'needs-check'), method('c.jpg', 'needs-check'), method('d.jpg', 'needs-check')],
    undefined, [{ source: 'e.webp', reason: 'unsupported-format', photo: true }]);
    expect(releaseSummaryText(report, '/r/report.json').split('\n')).toEqual([
      'Release complete: 1 of 4 photos released, 3 held, 1 not read.', '  held 2: y', '  held 1: x',
      '  not read: e.webp (unsupported-format)', 'Report: /r/report.json (exit 2)']);
  });
  it('groups holds by the check that held them and keeps measured details in each row', () => {
    const framing = (fill: string) => `qualification:framing(segmentation=subject-matte-needs-check,fill=${fill},centreOffset=0.000)`;
    const rows = [prepared('a.jpg', 'held', [framing('0.851')]), prepared('b.jpg', 'held', [framing('0.850')]),
      prepared('c.jpg', 'held', ['qualification:enlargement(ratio=6.25x,sourceLongest=320px,outputLongest=2000px)']),
      prepared('d.jpg', 'held', ['qualification:enlargement(ratio=2.50x,sourceLongest=800px,outputLongest=2000px)'])];
    const report = combineReleaseReport(rows, [method('a.jpg', 'needs-check'), method('b.jpg', 'needs-check'),
      method('c.jpg', 'needs-check', ['source-enlargement-required']), method('d.jpg', 'needs-check')]);
    expect(report.holdGroups).toEqual([
      { reason: 'qualification:framing', count: 2, photos: ['a.jpg', 'b.jpg'] },
      { reason: 'source-too-small', count: 2, photos: ['c.jpg', 'd.jpg'] },
    ]);
    expect(report.rows[0]?.reasons).toEqual([framing('0.851')]);
  });
  it('refuses missing, duplicate or unsolicited Method rows instead of silently changing coverage', () => {
    const rows = [prepared('a.jpg', 'held')];
    expect(() => combineReleaseReport(rows, [])).toThrow('coverage');
    expect(() => combineReleaseReport(rows, [method('b.jpg', 'written')])).toThrow('coverage');
    expect(() => combineReleaseReport(rows, [method('a.jpg', 'written'), method('a.jpg', 'written')])).toThrow('coverage');
  });
  it('prints one Method progress line per photo with the hold reason', () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => { lines.push(line); });
    methodProgressLine({ completed: 1, count: 2, skipped: false, row: method('a.jpg', 'written') });
    methodProgressLine({ completed: 2, count: 2, skipped: true, row: { ...method('b.jpg', 'needs-check', ['not-separated\n  at x']), holdReason: undefined } });
    spy.mockRestore();
    expect(lines).toEqual(['Method [1/2] written "a.jpg"', 'Method [2/2] resumed needs-check "b.jpg" (not-separated)']);
  });
  it('parses only the closed local options and refuses reserved paths', () => {
    expect(parseReleaseArgs(['--in', 'photos', '--out', 'release'])).toEqual({ input: resolve('photos'), out: resolve('release') });
    for (const args of [['--in', 'heldout', '--out', 'x'], ['--in', 'x', '--out', 'x', '--paid'], ['--in', 'x'],
      ['--in', 'x', '--in', 'y', '--out', 'z']]) expect(() => parseReleaseArgs(args)).toThrow();
  });
});

async function fixture() {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-test-')); roots.push(root);
  const input = join(root, 'input'); await mkdir(input);
  for (const name of ['a.jpg', 'b.jpg']) await writeFile(join(input, name), name);
  return { root, input, out: join(root, 'out') };
}

describe('catalogue release orchestration', () => {
  it('executes both existing stages with exact originals, stable settings and resumable reports', async () => {
    const options = await fixture();
    const prepare = vi.fn(async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held')]);
    const runMethod = vi.fn(async () => [method('b.jpg', 'written')]);
    const first = await runCatalogueRelease(options, { prepare, method: runMethod });
    expect(first.exitCode).toBe(0);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls[0]).toBeDefined();
    expect(runMethod).toHaveBeenCalledWith(expect.objectContaining({ sources: ['b.jpg'], input: options.input, resume: true, catalogueRelease: true, jobs: expect.any(Number) }));
    expect(JSON.parse(await readFile(join(options.out, 'prepare-held-sources.json'), 'utf8'))).toEqual(['b.jpg']);
    const second = await runCatalogueRelease(options, { prepare, method: runMethod });
    expect(second).toEqual(first);
    expect(prepare).toHaveBeenCalledTimes(2);
    await writeFile(join(options.input, 'a.jpg'), 'changed');
    await expect(runCatalogueRelease(options, { prepare, method: runMethod })).rejects.toThrow('changed');
    expect(prepare).toHaveBeenCalledTimes(2);
  });
  it('holds a Prepare photo with a detached island (a corner logo Prepare kept) so Method can remove it', async () => {
    const options = await fixture();
    await runCatalogueRelease(options, { prepare: async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'prepared')], method: vi.fn() });
    expect(JSON.parse(await readFile(join(options.out, 'spec.json'), 'utf8')).blockingQc).toContain('components');
  });
  it('skips Method when Prepare releases every photo', async () => {
    const options = await fixture();
    const runMethod = vi.fn();
    const report = await runCatalogueRelease(options, { prepare: async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'prepared')], method: runMethod });
    expect(report.released).toBe(2); expect(runMethod).not.toHaveBeenCalled();
  });
  it('records a fatal interrupted handoff as exit 1 and resumes it', async () => {
    const options = await fixture();
    const prepare = vi.fn(async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held')]);
    const failed = await runCatalogueRelease(options, { prepare, method: async () => { throw new Error('interrupted'); } });
    expect(failed).toMatchObject({ exitCode: 1, complete: false, released: 1, held: 1, error: 'interrupted' });
    const resumed = await runCatalogueRelease(options, { prepare, method: async () => [method('b.jpg', 'written')] });
    expect(resumed).toMatchObject({ exitCode: 0, complete: true, released: 2 });
  });
  it('writes an incomplete report when a stage returns invalid coverage', async () => {
    const options = await fixture();
    const runMethod = vi.fn();
    const failed = await runCatalogueRelease(options, { prepare: async () => [{ ...prepared('a.jpg', 'prepared'), complete: false }], method: runMethod });
    expect(failed).toMatchObject({ exitCode: 1, complete: false, count: 2, released: 0 });
    expect(runMethod).not.toHaveBeenCalled();
    const mismatched = await runCatalogueRelease(options, { prepare: async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held')],
      method: async () => [method('wrong.jpg', 'written')] });
    expect(mismatched).toMatchObject({ exitCode: 1, complete: false, released: 1, held: 1 });
  });
  it('rejects a keep-logo Look before any stage and uses a remove-logo Look for both stage settings', async () => {
    const options = await fixture();
    const { createMethodFile } = await import('./methodCreate');
    const look = join(options.root, 'custom.look.json');
    await createMethodFile({ file: look, name: 'Custom', size: '1000x800', margin: '0.1', background: '#fafafa', shadow: 'remove', removeLogo: true });
    const prepare = vi.fn(async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'prepared')]);
    await runCatalogueRelease({ ...options, look }, { prepare, method: vi.fn() });
    expect(JSON.parse(await readFile(join(options.out, 'spec.json'), 'utf8'))).toMatchObject({
      sizes: [{ width: 1000, height: 800 }], background: '#fafafa', framing: { margin: 0.1 }, shadow: 'none',
    });
    const keepLook = join(options.root, 'keep.look.json');
    await createMethodFile({ file: keepLook, name: 'Keep', size: '1000x800', removeLogo: false });
    await expect(runCatalogueRelease({ ...options, look: keepLook }, { prepare, method: vi.fn() })).rejects.toThrow('logos: remove');
    expect(prepare).toHaveBeenCalledTimes(1);
  });
  it('refuses overlapping destinations and fixture roots before processing', async () => {
    const options = await fixture();
    const prepare = vi.fn(); const runMethod = vi.fn();
    await expect(runCatalogueRelease({ ...options, out: join(options.input, 'out') }, { prepare, method: runMethod })).rejects.toThrow('separate');
    await expect(runCatalogueRelease({ ...options, input: resolve('tests/fixtures/photos/smb') }, { prepare, method: runMethod })).rejects.toThrow('fixture');
    expect(prepare).not.toHaveBeenCalled();
  });
  it('passes explicit concurrency and jobs to the stages and keeps them out of the saved run', async () => {
    const options = await fixture();
    const prepare = vi.fn(async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held')]);
    const runMethod = vi.fn(async () => [method('b.jpg', 'written')]);
    const first = await runCatalogueRelease({ ...options, jobs: 4, concurrency: 3 }, { prepare, method: runMethod });
    expect(prepare).toHaveBeenLastCalledWith(expect.objectContaining({ concurrency: 3 }));
    expect(runMethod).toHaveBeenLastCalledWith(expect.objectContaining({ jobs: 4 }));
    expect(await readFile(join(options.out, 'release-run.json'), 'utf8')).not.toMatch(/"(jobs|concurrency)"/u);
    const resumed = await runCatalogueRelease({ ...options, jobs: 2, concurrency: 1 }, { prepare, method: runMethod });
    expect(runMethod).toHaveBeenLastCalledWith(expect.objectContaining({ jobs: 2 }));
    expect(resumed).toEqual(first);
  });
  it('derives defaults of at least one and at most eight, and refuses out-of-range numbers', async () => {
    const { concurrency, jobs } = await releaseWorkers({});
    for (const n of [concurrency, jobs]) { expect(n).toBeGreaterThanOrEqual(1); expect(n).toBeLessThanOrEqual(8); }
    await expect(releaseWorkers({ jobs: 0 })).rejects.toThrow('--jobs');
    await expect(releaseWorkers({ concurrency: 9 })).rejects.toThrow('--concurrency');
    expect(parseReleaseArgs(['--in', 'a', '--out', 'b', '--jobs', '4', '--concurrency', '3', '--dry-run']))
      .toMatchObject({ jobs: 4, concurrency: 3, dryRun: true });
    expect(() => parseReleaseArgs(['--in', 'a', '--out', 'b', '--jobs', '0'])).toThrow();
    expect(() => parseReleaseArgs(['--in', 'a', '--out', 'b', '--jobs', 'x'])).toThrow();
  });
  it('dry run validates and plans without creating the output folder or calling a stage', async () => {
    const options = await fixture();
    const plan = await planCatalogueRelease({ ...options, jobs: 4, concurrency: 3, dryRun: true });
    expect(plan).toMatchObject({
      dryRun: true, count: 2, jobs: 4, concurrency: 3, resumesExistingRun: false,
      skippedPhotos: 0,
      frame: { width: 2000, height: 2000 },
      look: { background: '#ffffff', margin: 0.075, shadow: 'keep', allowSmaller: true },
    });
    expect(plan).not.toHaveProperty('exitCode');
    const noSmallerPlan = await planCatalogueRelease({ ...options, noSmaller: true, dryRun: true });
    expect(noSmallerPlan.look).toMatchObject({ allowSmaller: false });
    await expect(readdir(options.out)).rejects.toThrow();
    await mkdir(options.out);
    await planCatalogueRelease({ ...options, dryRun: true });
    expect(await readdir(options.out)).toEqual([]);
    await expect(planCatalogueRelease({ ...options, out: join(options.input, 'out'), dryRun: true })).rejects.toThrow('separate');
  });
  it('lists photos it cannot read and subfolders instead of silently dropping them, and exits 2 for them', async () => {
    const options = await fixture();
    for (const name of ['c.avif', 'd.TIF', 'e.gif', 'notes.txt', '.DS_Store']) await writeFile(join(options.input, name), name);
    await mkdir(join(options.input, 'more')); await writeFile(join(options.input, 'more', 'a.jpg'), 'a.jpg');
    const expected = [
      { source: 'c.avif', reason: 'unsupported-format', photo: true }, { source: 'd.TIF', reason: 'unsupported-format', photo: true },
      { source: 'e.gif', reason: 'unsupported-format', photo: true }, { source: 'more/', reason: 'subfolder-not-read', photo: true },
      { source: 'notes.txt', reason: 'not-an-image', photo: false },
    ] satisfies ReleaseSkipped[];
    expect(await planCatalogueRelease({ ...options, dryRun: true })).toMatchObject({ count: 2, skipped: expected, skippedPhotos: 4 });
    const report = await runCatalogueRelease(options, { prepare: async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'prepared')], method: vi.fn() });
    expect(report).toMatchObject({ count: 2, released: 2, held: 0, skippedPhotos: 4, skipped: expected, exitCode: 2 });
    expect(combineReleaseReport([prepared('a.jpg', 'prepared')], [], undefined, [expected[4]!]).exitCode).toBe(0);
  });
  it('ignores macOS dotfiles, AppleDouble sidecars, and hidden directories in flat plan and release', async () => {
    const options = await fixture();
    await writeFile(join(options.input, '.DS_Store'), 'junk');
    await writeFile(join(options.input, '._a.jpg'), 'appledouble-not-a-jpeg');
    await mkdir(join(options.input, '.hidden'));
    await writeFile(join(options.input, '.hidden', 'b.jpg'), 'hidden-jpg');
    const plan = await planCatalogueRelease({ ...options, dryRun: true });
    expect(plan).toMatchObject({ count: 2, skipped: [] });
    const prepare = vi.fn(async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'prepared')]);
    const report = await runCatalogueRelease(options, { prepare, method: vi.fn() });
    expect(report).toMatchObject({ count: 2, released: 2, held: 0, skippedPhotos: 0, skipped: [], exitCode: 0 });
  });
  it('names added, removed, or modified photos and Look changes on resume mismatch', async () => {
    const options = await fixture();
    const prepare = vi.fn(async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'prepared')]);
    const runMethod = vi.fn(async () => []);
    await runCatalogueRelease(options, { prepare, method: runMethod });

    // Modified file
    await writeFile(join(options.input, 'a.jpg'), 'modified-a');
    await expect(runCatalogueRelease(options, { prepare, method: runMethod }))
      .rejects.toThrow(/modified a\.jpg/u);
    await writeFile(join(options.input, 'a.jpg'), 'a.jpg');

    // Added files (>3 to verify (+N more) summary)
    for (const name of ['c.jpg', 'd.jpg', 'e.jpg', 'f.jpg']) await writeFile(join(options.input, name), name);
    await expect(runCatalogueRelease(options, { prepare, method: runMethod }))
      .rejects.toThrow(/added c\.jpg, d\.jpg, e\.jpg \(\+1 more\)/u);
    for (const name of ['c.jpg', 'd.jpg', 'e.jpg', 'f.jpg']) await rm(join(options.input, name));

    // Removed file
    await rm(join(options.input, 'b.jpg'));
    await expect(runCatalogueRelease(options, { prepare, method: runMethod }))
      .rejects.toThrow(/removed b\.jpg/u);
    await writeFile(join(options.input, 'b.jpg'), 'b.jpg');

    // Changed Look
    const savedLook = JSON.parse(await readFile(join(options.out, 'remove-logo.look.json'), 'utf8'));
    const otherLook = join(options.root, 'other.look.json');
    savedLook.artifact.targetProfile.width = 1600;
    savedLook.artifact.targetProfile.height = 1600;
    await writeFile(otherLook, JSON.stringify(savedLook));
    await expect(runCatalogueRelease({ ...options, look: otherLook }, { prepare, method: runMethod }))
      .rejects.toThrow(/Look or settings changed/u);
  });
  it('produces an identical report at concurrency 1 and 4', async () => {
    const run = async (n: number) => {
      const options = await fixture();
      return runCatalogueRelease({ ...options, concurrency: n, jobs: n }, { prepare: async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held')],
        method: async () => [method('b.jpg', 'written')] });
    };
    expect(await run(4)).toEqual(await run(1));
  });
});
