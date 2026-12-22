import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ImageRow } from './report';
import type { MethodRunRow } from './methodRun';
import {
  combineReleaseReport,
  heldReleaseSources,
  type ReleaseSkipped,
  methodProgressLine,
  parseReleaseArgs,
  releaseSummaryText,
  planCatalogueRelease,
  releaseWorkers,
  runCatalogueRelease,
  releaseFallbackEdge,
  releaseLongEdge,
  RELEASE_TREE_REPORT,
  releaseTreeSummaryText,
  combineReleaseTree,
} from './release';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { MethodRunOptions } from './methodRun';
import { measureCatalogueSetRow } from '@/lib/automation/generalImage/catalogueSetSummary';
import { deriveSetTarget } from './deriveSetTarget';
import { learnBrandMarks, serializeBrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { parseListings } from './identity';
import { createMethodFile } from './methodCreate';
import { STALE_METHOD_FILE } from './methodSubjectAdmission';
import type { PaidOutlineOutcome } from './paidOutline';
import { LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';
import type { ReleasePersonReading } from './releasePersonCheck';
import type { Options } from './args';
import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import {
  readReleasePerson,
  releasePersonHoldReason,
  samSeesPersonOrAnimal,
  type ReleasePersonPorts,
} from './releasePersonCheck';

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

describe('release.fallback', () => {
  const roots: string[] = [];
  afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

  const prepared = (source: string, status: ImageRow['status']) => ({
    sourceImage: source, listingId: source, imageId: source, status, complete: true, approvedForRelease: status === 'prepared',
    sourceSha256: 'a'.repeat(64), outputs: status === 'prepared' ? [{ path: source, sha256: 'b'.repeat(64) }] : [], exceptions: [],
  });
  const written = (source: string): MethodRunRow => ({ source, status: 'written', failures: [], sourceSha256: 'a'.repeat(64),
    originalUnchanged: true, outputs: [{ path: source + '.png', sha256: 'c'.repeat(64), verified: true }] });
  const whitePng = (width: number, height: number) => encodeRgba8Png({ width, height, data: new Uint8Array(width * height * 4).fill(255) });

  async function folder(files: Record<string, Uint8Array | string>) {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/release-fallback-test-')); roots.push(root);
    const input = join(root, 'input'); await mkdir(input);
    for (const [name, bytes] of Object.entries(files)) await writeFile(join(input, name), bytes);
    return { input, out: join(root, 'out') };
  }

  /** Runs a release on fake stages and returns the Look and options Method was handed, and the saved Prepare spec. */
  async function release(files: Record<string, Uint8Array | string>) {
    const options = await folder(files);
    const names = Object.keys(files).sort();
    const runMethod = vi.fn(async (_: MethodRunOptions) => names.slice(3).map(written));
    const report = await runCatalogueRelease(options, {
      prepare: async () => names.map((name, i) => prepared(name, i < 3 ? 'prepared' : 'held')), method: runMethod });
    const spec = JSON.parse(await readFile(join(options.out, 'spec.json'), 'utf8')) as { sizes: { width: number; height: number }[] };
    const handed = runMethod.mock.calls[0]![0];
    const target = (handed.method as { artifact: { targetProfile: { width: number; height: number } } }).artifact.targetProfile;
    return { report, spec, handed, target };
  }

  describe('catalogue release fallback Look', () => {
    it('derives the edge with the set-target rule from long edges; unreadable headers are ignored when one is readable; none readable or an empty folder keeps 2000', () => {
      expect(releaseFallbackEdge([])).toBe(2000);
      expect(releaseFallbackEdge([1000, 1000, null])).toBe(1000);
      expect(releaseFallbackEdge([null, null])).toBe(2000);
      expect(releaseFallbackEdge([3000, 2400, 2000])).toBe(2000);
      expect(releaseFallbackEdge([1000, 1000, 1000, 1000, 1000])).toBe(1000);
      expect(releaseFallbackEdge([1300, 1500, 1500, 4000])).toBe(1200);
      expect(releaseFallbackEdge([640])).toBe(1000);
      expect(releaseLongEdge(whitePng(1000, 800))).toBe(1000);
      expect(releaseLongEdge(new TextEncoder().encode('not an image'))).toBeNull();
    });
    it('is the same edge deriveSetTarget gives a measured set over those long edges', () => {
      const white = { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(255) };
      const rows = [0, 1, 2].map(i => measureCatalogueSetRow({ photoId: `r${i}`, raster: white }));
      for (const edges of [[1000, 1500, 1500, 4000], [1600, 1700, 1800], [900, 950, 5000]]) {
        expect(releaseFallbackEdge(edges)).toBe(deriveSetTarget(rows, { folderLongEdges: edges }).target.height);
      }
    });
    it('sizes both stages to a folder of 1000 px originals and lets Method learn from every original', async () => {
      const files = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map(name => [name + '.png', whitePng(1000, 1000)]));
      const { report, spec, handed, target } = await release(files);
      expect(spec.sizes).toEqual([{ name: 'square', width: 1000, height: 1000 }]);
      expect(target).toMatchObject({ width: 1000, height: 1000 });
      expect(handed).toMatchObject({ sources: ['d.png', 'e.png'], witnessSources: ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'] });
      expect(report).toMatchObject({ released: 5, held: 0, exitCode: 0 });
    });
    it('keeps today\'s 2000 x 2000 Look for large originals and for files whose size the header does not give', async () => {
      const large = await release(Object.fromEntries(['a', 'b', 'c', 'd'].map(name => [name + '.png', whitePng(1600, 2400)])));
      expect(large.spec.sizes).toEqual([{ name: 'square', width: 2000, height: 2000 }]);
      expect(large.target).toMatchObject({ width: 2000, height: 2000 });
      const unknown = await release({ 'a.jpg': 'a', 'b.jpg': 'b', 'c.jpg': 'c', 'd.jpg': 'd' });
      expect(unknown.spec.sizes).toEqual([{ name: 'square', width: 2000, height: 2000 }]);
    });
  });
});

describe('release.options', () => {
  const roots: string[] = [];
  afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

  const prepared = (source: string, status: ImageRow['status'], reasons: string[] = []) => ({
    sourceImage: source, listingId: source, imageId: source, status, complete: true,
    approvedForRelease: status === 'prepared', sourceSha256: 'a'.repeat(64),
    outputs: status === 'prepared' ? [{ path: source, sha256: 'b'.repeat(64) }] : [],
    exceptions: reasons.map(reason => ({ reason, blocking: true })),
  });
  const methodRow = (source: string, status: MethodRunRow['status'], failures: string[] = []): MethodRunRow => ({
    source, status, failures, sourceSha256: 'a'.repeat(64), originalUnchanged: true,
    outputs: status === 'written' ? [{ path: source + '.png', sha256: 'c'.repeat(64), verified: true }] : [],
  });
  const paidOutlineOutcome = (mattes: string, admittedSources: readonly string[]): PaidOutlineOutcome => ({
    admittedSources,
    mattes,
    summary: {
      model: 'gemini-nano-banana-3', revision: 'test', eligible: admittedSources.length,
      sent: admittedSources.length, admitted: admittedSources.length, refused: 0, failed: 0, cached: 0, notSent: 0,
      spend: { capMicros: 1_000_000, reservePerPhotoMicros: 100_000, thisRunMicros: 1000, ledgerMicros: 1000 },
      photos: [],
    },
  });

  async function fixture(files: readonly string[] = ['a.jpg', 'b.jpg']) {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/release-options-test-')); roots.push(root);
    const input = join(root, 'input');
    for (const file of files) {
      await mkdir(join(input, file, '..'), { recursive: true });
      await writeFile(join(input, file), file);
    }
    return { root, input, out: join(root, 'out') };
  }

  function savedBrandMarksJson(markRgb: readonly [number, number, number] = [18, 72, 138]): string {
    const specs = [
      { px: 56, py: 44, pw: 92, ph: 112, rgb: [55, 75, 105] },
      { px: 76, py: 54, pw: 72, ph: 96, rgb: [125, 65, 55] },
      { px: 48, py: 68, pw: 110, ph: 72, rgb: [45, 105, 70] },
    ] as const;
    const rasters = specs.map(s => {
      const width = 220, height = 220, rgba = new Uint8Array(width * height * 4).fill(255);
      for (let y = s.py; y < s.py + s.ph; y++) {
        for (let x = s.px; x < s.px + s.pw; x++) rgba.set([s.rgb[0], s.rgb[1], s.rgb[2], 255], (y * width + x) * 4);
      }
      const mx = width - 54, my = height - 20, mw = 46, mh = 15;
      for (let y = my; y < my + mh; y++) {
        for (let x = mx; x < mx + mw; x++) {
          const inner = y >= my + 5 && y < my + 10 && x >= mx + 8 && x < mx + mw - 8 && ((x - mx) % 6) < 4;
          rgba.set(inner ? [255, 255, 255, 255] : [markRgb[0], markRgb[1], markRgb[2], 255], (y * width + x) * 4);
        }
      }
      return { width, height, rgba };
    });
    return serializeBrandMarkSet(learnBrandMarks(rasters));
  }

  describe('catalogue release --brand-marks and --save-brand-marks', () => {
    it('parses both flags, rejects invalid combinations and held-out paths', () => {
      expect(parseReleaseArgs(['--in', 'a', '--out', 'b', '--brand-marks', 'marks.json']))
        .toEqual({ input: resolve('a'), out: resolve('b'), brandMarks: resolve('marks.json') });
      expect(parseReleaseArgs(['--in', 'a', '--out', 'b', '--save-brand-marks', 'saved.json']))
        .toEqual({ input: resolve('a'), out: resolve('b'), saveBrandMarks: resolve('saved.json') });
      expect(parseReleaseArgs(['--in', 'a', '--out', 'b', '--recursive', '--brand-marks', 'marks.json']))
        .toEqual({ input: resolve('a'), out: resolve('b'), recursive: true, brandMarks: resolve('marks.json') });
      expect(() => parseReleaseArgs(['--in', 'a', '--out', 'b', '--brand-marks', 'm.json', '--save-brand-marks', 's.json'])).toThrow(/cannot be combined/u);
      expect(() => parseReleaseArgs(['--in', 'a', '--out', 'b', '--recursive', '--save-brand-marks', 's.json'])).toThrow(/--recursive/u);
      expect(() => parseReleaseArgs(['--in', 'a', '--out', 'b', '--brand-marks', 'heldout/m.json'])).toThrow();
      expect(() => parseReleaseArgs(['--in', 'a', '--out', 'b', '--save-brand-marks', 'holdout/s.json'])).toThrow();
    });

    it('validates --brand-marks before any stage, forwards it to Method and recursive subfolders, and binds its digest on resume', async () => {
      const options = await fixture(['sku1/a.jpg', 'sku2/b.jpg']);
      const marksA = join(options.root, 'marks-a.json');
      const marksB = join(options.root, 'marks-b.json');
      await writeFile(marksA, savedBrandMarksJson([18, 72, 138]));
      await writeFile(marksB, savedBrandMarksJson([138, 32, 18]));

      const badMarks = join(options.root, 'bad.json');
      await writeFile(badMarks, '{}');
      const prepare = vi.fn(async () => [prepared('a.jpg', 'held')]);
      const runMethod = vi.fn(async (opts: MethodRunOptions) => (opts.sources ?? []).map(source => methodRow(source, 'written')));
      await expect(runCatalogueRelease({ ...options, recursive: true, brandMarks: badMarks }, { prepare, method: runMethod }))
        .rejects.toThrow(/saved brand-mark set/u);
      expect(prepare).not.toHaveBeenCalled();

      const plan = await planCatalogueRelease({ ...options, recursive: true, brandMarks: marksA, dryRun: true, jobs: 1, concurrency: 1 });
      expect(plan).toMatchObject({ brandMarks: { source: 'marks-a.json', templates: 1 } });

      const prepareByFolder = vi.fn(async (opts: { listings: string }) => {
        const { listings } = JSON.parse(await readFile(opts.listings, 'utf8')) as { listings: { images: { path: string }[] }[] };
        return listings.map(l => prepared(l.images[0]!.path, 'held'));
      });
      const report = await runCatalogueRelease({ ...options, recursive: true, brandMarks: marksA, jobs: 1, concurrency: 1 }, { prepare: prepareByFolder, method: runMethod });
      expect(report).toMatchObject({ count: 2, released: 2, held: 0, exitCode: 0 });
      expect(runMethod).toHaveBeenCalledTimes(2);
      expect(runMethod.mock.calls[0]![0]).toMatchObject({ brandMarks: marksA });
      expect(runMethod.mock.calls[1]![0]).toMatchObject({ brandMarks: marksA });

      const savedRun = JSON.parse(await readFile(join(options.out, 'sku1', 'release-run.json'), 'utf8')) as { brandMarksDigest?: string };
      expect(savedRun.brandMarksDigest).toMatch(/^[a-f0-9]{64}$/u);

      // Resuming with the same marks succeeds; changing or dropping --brand-marks is refused with a clear reason.
      await expect(runCatalogueRelease({ ...options, recursive: true, brandMarks: marksA, jobs: 1, concurrency: 1 }, { prepare: prepareByFolder, method: runMethod }))
        .resolves.toMatchObject({ count: 2, released: 2, exitCode: 0 });
      await expect(runCatalogueRelease({ ...options, recursive: true, brandMarks: marksB, jobs: 1, concurrency: 1 }, { prepare: prepareByFolder, method: runMethod }))
        .rejects.toThrow(/--brand-marks changed/u);
      await expect(runCatalogueRelease({ ...options, recursive: true, jobs: 1, concurrency: 1 }, { prepare: prepareByFolder, method: runMethod }))
        .rejects.toThrow(/--brand-marks changed/u);
    });

    it('forwards --save-brand-marks only to the first Method pass, validates path before stages, and notes when Prepare releases all photos', async () => {
      const options = await fixture(['a.jpg', 'b.jpg']);
      const existingFile = join(options.root, 'exists.json');
      await writeFile(existingFile, 'x');
      const prepare = vi.fn(async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held')]);
      const runMethod = vi.fn(async (opts: MethodRunOptions) => (opts.sources ?? []).map(source => methodRow(source, 'needs-check', ['not-separated'])));

      // Existing file, missing parent, and path inside --in are refused before Prepare runs.
      await expect(runCatalogueRelease({ ...options, saveBrandMarks: existingFile }, { prepare, method: runMethod }))
        .rejects.toThrow(/never overwritten/u);
      await expect(runCatalogueRelease({ ...options, saveBrandMarks: join(options.out, 'marks.json') }, { prepare, method: runMethod }))
        .rejects.toThrow(/existing folder/u);
      await expect(runCatalogueRelease({ ...options, saveBrandMarks: join(options.input, 'marks.json') }, { prepare, method: runMethod }))
        .rejects.toThrow(/outside the input and output/u);
      expect(prepare).not.toHaveBeenCalled();

      // With --paid-outline, saveBrandMarks goes only to the first Method pass, never the second.
      const savePath = join(options.root, 'learned.json');
      const outline = vi.fn(async () => paidOutlineOutcome(join(options.root, 'mattes'), ['b.jpg']));
      await runCatalogueRelease({ ...options, saveBrandMarks: savePath, paidOutlineCapMicros: 1_000_000 }, { prepare, method: runMethod, outline });
      expect(runMethod).toHaveBeenCalledTimes(2);
      expect(runMethod.mock.calls[0]![0]).toMatchObject({ saveBrandMarks: savePath });
      expect(runMethod.mock.calls[1]![0]).not.toHaveProperty('saveBrandMarks');

      // With --paid-outline and --brand-marks, brandMarks goes to both Method passes.
      const paidWithMarks = await fixture(['a.jpg', 'b.jpg']);
      const marksPath = join(paidWithMarks.root, 'marks.json');
      await writeFile(marksPath, savedBrandMarksJson());
      const runMethod2 = vi.fn(async (opts: MethodRunOptions) => (opts.sources ?? []).map(source => methodRow(source, 'needs-check', ['not-separated'])));
      await runCatalogueRelease({ ...paidWithMarks, brandMarks: marksPath, paidOutlineCapMicros: 1_000_000 }, { prepare, method: runMethod2, outline });
      expect(runMethod2).toHaveBeenCalledTimes(2);
      expect(runMethod2.mock.calls[0]![0]).toMatchObject({ brandMarks: marksPath });
      expect(runMethod2.mock.calls[1]![0]).toMatchObject({ brandMarks: marksPath });

      // Without --brand-marks, release-run.json stays unchanged (no brandMarksDigest field).
      const binding = JSON.parse(await readFile(join(options.out, 'release-run.json'), 'utf8')) as Record<string, unknown>;
      expect(binding).not.toHaveProperty('brandMarksDigest');

      // When Prepare releases all photos, Method does not run and stderr explains why no marks file was written.
      const allPrepared = await fixture(['a.jpg', 'b.jpg']);
      const stderr: string[] = [];
      const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => { stderr.push(line); });
      try {
        const report = await runCatalogueRelease(
          { ...allPrepared, saveBrandMarks: join(allPrepared.root, 'none.json') },
          { prepare: async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'prepared')], method: vi.fn() },
        );
        expect(report.exitCode).toBe(0);
        expect(stderr.some(line => line.includes('--save-brand-marks') && line.includes('Method did not run'))).toBe(true);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('catalogue release --baseline', () => {
    it('parses fractions in (0, 1] and refuses invalid values', () => {
      expect(parseReleaseArgs(['--in', 'a', '--out', 'b', '--baseline', '0.85']))
        .toEqual({ input: resolve('a'), out: resolve('b'), baseline: 0.85 });
      expect(parseReleaseArgs(['--in', 'a', '--out', 'b', '--baseline', '.9']))
        .toEqual({ input: resolve('a'), out: resolve('b'), baseline: 0.9 });
      expect(parseReleaseArgs(['--in', 'a', '--out', 'b', '--baseline', '1']))
        .toEqual({ input: resolve('a'), out: resolve('b'), baseline: 1 });
      for (const bad of ['0', '-0.5', '1.01', 'abc', 'NaN', '0.85px', '1e0']) {
        expect(() => parseReleaseArgs(['--in', 'a', '--out', 'b', '--baseline', bad]), bad).toThrow(/--baseline/u);
      }
    });

    it('forwards --baseline to Prepare spec/listings and both Method passes, binds on resume, and keeps defaults untouched when omitted', async () => {
      const plain = await fixture(['a.jpg', 'b.jpg']);
      const prepare = vi.fn(async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held')]);
      const runMethodPlain = vi.fn(async (opts: MethodRunOptions) => (opts.sources ?? []).map(source => methodRow(source, 'written')));
      const plainPlan = await planCatalogueRelease({ ...plain, dryRun: true, jobs: 1, concurrency: 1 });
      expect(plainPlan.look).not.toHaveProperty('baseline');
      await runCatalogueRelease({ ...plain, jobs: 1, concurrency: 1 }, { prepare, method: runMethodPlain });
      expect(JSON.parse(await readFile(join(plain.out, 'spec.json'), 'utf8')).framing).not.toHaveProperty('baseline');
      expect(JSON.parse(await readFile(join(plain.out, 'listings.json'), 'utf8')).listings[0].images[0]).toEqual({ path: 'a.jpg' });
      expect(JSON.parse(await readFile(join(plain.out, 'release-run.json'), 'utf8'))).not.toHaveProperty('baseline');
      expect(runMethodPlain.mock.calls[0]![0]).not.toHaveProperty('baseline');

      const withBase = await fixture(['a.jpg', 'b.jpg']);
      await expect(runCatalogueRelease({ ...withBase, baseline: 0 }, { prepare, method: runMethodPlain }))
        .rejects.toThrow(/--baseline/u);
      const plan = await planCatalogueRelease({ ...withBase, baseline: 0.85, dryRun: true, jobs: 1, concurrency: 1 });
      expect(plan.look).toMatchObject({ baseline: 0.85 });

      const runMethod = vi.fn(async (opts: MethodRunOptions) => (opts.sources ?? []).map(source => methodRow(source, 'needs-check', ['not-separated'])));
      const outline = vi.fn(async () => paidOutlineOutcome(join(withBase.root, 'mattes'), ['b.jpg']));
      await runCatalogueRelease(
        { ...withBase, baseline: 0.85, paidOutlineCapMicros: 1_000_000, jobs: 1, concurrency: 1 },
        { prepare, method: runMethod, outline },
      );

      const spec = JSON.parse(await readFile(join(withBase.out, 'spec.json'), 'utf8')) as { framing: { baseline?: unknown } };
      expect(spec.framing.baseline).toEqual({ fraction: 0.85, role: 'product', view: 'catalogue' });
      const listingsJson = JSON.parse(await readFile(join(withBase.out, 'listings.json'), 'utf8')) as unknown;
      const parsedListings = parseListings(listingsJson);
      expect(parsedListings.map(l => l.images[0])).toEqual([
        { path: 'a.jpg', role: 'product', view: 'catalogue' },
        { path: 'b.jpg', role: 'product', view: 'catalogue' },
      ]);
      expect(runMethod).toHaveBeenCalledTimes(2);
      expect(runMethod.mock.calls[0]![0]).toMatchObject({ baseline: 0.85 });
      expect(runMethod.mock.calls[1]![0]).toMatchObject({ baseline: 0.85 });

      // Resuming with a different or omitted --baseline refuses with --baseline changed.
      await expect(runCatalogueRelease({ ...withBase, baseline: 0.9, jobs: 1, concurrency: 1 }, { prepare, method: runMethod }))
        .rejects.toThrow(/--baseline changed/u);
      await expect(runCatalogueRelease({ ...withBase, jobs: 1, concurrency: 1 }, { prepare, method: runMethod }))
        .rejects.toThrow(/--baseline changed/u);
    });
  });

  describe('catalogue release Look refusals', () => {
    it('replaces raw local-capability-mismatch with the stale-method guidance before running any stage', async () => {
      const options = await fixture(['a.jpg']);
      const lookPath = join(options.root, 'stale.look.json');
      await createMethodFile({ file: lookPath, name: 'Stale', size: '1000x1000', removeLogo: true });
      const parsed = JSON.parse(await readFile(lookPath, 'utf8')) as { artifact: { helpers: { digest: string }[] } };
      parsed.artifact.helpers[0]!.digest = '0'.repeat(64);
      await writeFile(lookPath, JSON.stringify(parsed, null, 2));

      const prepare = vi.fn();
      await expect(planCatalogueRelease({ ...options, look: lookPath, dryRun: true })).rejects.toThrow(STALE_METHOD_FILE);
      await expect(runCatalogueRelease({ ...options, look: lookPath }, { prepare, method: vi.fn() })).rejects.toThrow(STALE_METHOD_FILE);
      expect(prepare).not.toHaveBeenCalled();
    });

    it('directs replace-logo Looks to method run while keeping the logos: remove refusal', async () => {
      const options = await fixture(['a.jpg']);
      const logoPath = join(options.root, 'logo.png');
      const rgba = new Uint8Array(64 * 32 * 4);
      for (let i = 0; i < rgba.length; i += 4) rgba.set([18, 72, 138, 255], i);
      await writeFile(logoPath, encodeRgba8Png({ width: 64, height: 32, data: rgba }));
      const replaceLook = join(options.root, 'replace.look.json');
      await createMethodFile({ file: replaceLook, name: 'Replace', size: '1000x1000', replacement: logoPath, removeLogo: false });

      const prepare = vi.fn();
      await expect(planCatalogueRelease({ ...options, look: replaceLook, dryRun: true }))
        .rejects.toThrow(/logos: remove.*npm run method -- run --method LOOK/u);
      await expect(runCatalogueRelease({ ...options, look: replaceLook }, { prepare, method: vi.fn() }))
        .rejects.toThrow(/logos: remove.*npm run method -- run --method LOOK/u);
      expect(prepare).not.toHaveBeenCalled();
    });
  });
});

describe('release.person', () => {
  const roots: string[] = [];
  afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
  const prepared = (source: string, status: ImageRow['status']) => ({
    sourceImage: source, listingId: source, imageId: source, status, complete: true,
    approvedForRelease: status === 'prepared', sourceSha256: 'a'.repeat(64),
    outputs: status === 'prepared' ? [{ path: source, sha256: 'b'.repeat(64) }] : [], exceptions: [],
  });
  const method = (source: string, status: MethodRunRow['status']): MethodRunRow => ({
    source, status, failures: status === 'written' ? [] : ['not-separated'], sourceSha256: 'a'.repeat(64), originalUnchanged: true,
    outputs: status === 'written' ? [{ path: source + '.png', sha256: 'c'.repeat(64), verified: true }] : [],
  });
  async function fixture(names: string[]) {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/release-person-')); roots.push(root);
    const input = join(root, 'input'); await mkdir(input);
    for (const name of names) await writeFile(join(input, name), name);
    return { input, out: join(root, 'out') };
  }
  const PREPARE = async () => [prepared('a.jpg', 'prepared'), prepared('b.jpg', 'held'), prepared('c.jpg', 'held'), prepared('d.jpg', 'prepared')];
  const METHOD = async () => [method('b.jpg', 'written'), method('c.jpg', 'needs-check')];

  describe('release person check', () => {
    it('holds a person photo as lifestyle whichever stage released it, and checks only rows about to be released', async () => {
      const options = await fixture(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
      const readings = new Map<string, ReleasePersonReading>([
        ['a.jpg', { verdict: 'person', personShare: 0.2 }], ['b.jpg', { verdict: 'person', personShare: 0.3, samSeesPerson: true }],
        ['d.jpg', { verdict: 'set-aside', personShare: 0.1, samSeesPerson: false }]]);
      const personCheck = vi.fn(async () => readings);
      const report = await runCatalogueRelease(options, { prepare: PREPARE, method: METHOD, personCheck });
      expect(personCheck).toHaveBeenCalledTimes(1);
      expect(personCheck).toHaveBeenCalledWith(expect.objectContaining({ input: expect.any(String), sources: ['a.jpg', 'b.jpg', 'd.jpg'], jobs: expect.any(Number) }));
      expect(report).toMatchObject({ count: 4, released: 1, held: 3, exitCode: 2 });
      const [a, b, c, d] = report.rows;
      expect(a).toMatchObject({ status: 'held', route: null, outputs: [], reasons: [LIFESTYLE_SOURCE_HOLD], personCheck: { verdict: 'person' } });
      expect(b).toMatchObject({ status: 'held', route: null, outputs: [], reasons: [LIFESTYLE_SOURCE_HOLD] });
      expect(c).toMatchObject({ status: 'held', reasons: ['prepare:held', 'not-separated'] });
      expect(c).not.toHaveProperty('personCheck');
      // SAM set the person-model mask aside: released as before, with the reading on the row.
      expect(d).toMatchObject({ status: 'released', route: 'prepare', outputs: [{ path: 'prepared/d.jpg' }], personCheck: { verdict: 'set-aside' } });
      expect(report.holdGroups.find(group => group.reason === 'room-scene')?.photos).toEqual(['a.jpg', 'b.jpg']);
    });
    it('holds every row about to be released when the check fails, or has no reading for a row', async () => {
      const options = await fixture(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
      const failing = await runCatalogueRelease(options, { prepare: PREPARE, method: METHOD, personCheck: async () => { throw new Error('model gone\n at x'); } });
      expect(failing).toMatchObject({ released: 0, held: 4 });
      expect(failing.rows[0]).toMatchObject({ reasons: ['person-check-unavailable'], personCheck: { verdict: 'unavailable', error: 'model gone' } });
      const partial = combineReleaseReport(await PREPARE(), await METHOD(), undefined, [], undefined, undefined, new Map([['a.jpg', { verdict: 'clear' }]]));
      expect(partial.rows.map(row => row.status)).toEqual(['released', 'held', 'held', 'held']);
      expect(partial.rows[0]).not.toHaveProperty('personCheck');
      expect(partial.rows[3]?.reasons).toEqual(['person-check-unavailable']);
    });
    it('leaves the report exactly as before when every photo reads clear or no check runs', async () => {
      const before = combineReleaseReport(await PREPARE(), await METHOD());
      const clear = new Map<string, ReleasePersonReading>(['a.jpg', 'b.jpg', 'd.jpg'].map(source => [source, { verdict: 'clear' }]));
      expect(combineReleaseReport(await PREPARE(), await METHOD(), undefined, [], undefined, undefined, clear)).toEqual(before);
      const options = await fixture(['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
      const personCheck = vi.fn(async () => clear);
      expect(await runCatalogueRelease(options, { prepare: PREPARE, method: METHOD, personCheck })).toEqual(before);
      const none = await fixture(['a.jpg', 'b.jpg']);
      const skipped = vi.fn(async () => new Map());
      await runCatalogueRelease(none, { prepare: async () => [prepared('a.jpg', 'held'), prepared('b.jpg', 'held')],
        method: async () => [method('a.jpg', 'needs-check'), method('b.jpg', 'needs-check')], personCheck: skipped });
      expect(skipped).not.toHaveBeenCalled();
    });
  });
});

describe('release.recursive', () => {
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

    it('logs folder progress, still stops on a folder startup error, and refuses stage-dir collisions', async () => {
      // Stage-dir collisions when root holds originals alongside prepared/, method/, or outline/
      for (const stageDir of ['prepared', 'method', 'outline']) {
        const collision = await tree(['root.jpg', `${stageDir}/item.jpg`]);
        await expect(planCatalogueRelease({ ...collision, recursive: true, dryRun: true })).rejects.toThrow(new RegExp(stageDir, 'u'));
        await expect(runCatalogueRelease({ ...collision, recursive: true }, { prepare: prepareAll, method: vi.fn() })).rejects.toThrow(new RegExp(stageDir, 'u'));
        await expect(readdir(collision.out)).rejects.toThrow();
      }

      // Folder progress; a folder that cannot start still stops the whole tree as before
      const options = await tree(['a/one.jpg', 'b/two.jpg']);
      const run = { ...options, recursive: true as const, jobs: 1, concurrency: 1 };
      const plan = await planCatalogueRelease({ ...run, dryRun: true });
      expect(plan).toMatchObject({
        recursive: true, count: 2, skippedPhotos: 0,
        frame: { width: 2000, height: 2000 },
        look: { background: '#ffffff', margin: 0.075, shadow: 'keep', allowSmaller: true },
      });

      const stderr: string[] = [];
      const errSpy = vi.spyOn(console, 'error').mockImplementation((line: string) => { stderr.push(line); });
      try {
        const report = await runCatalogueRelease(run, { prepare: prepareAll, method: vi.fn() });
        expect(stderr).toContain('Folder [1/2]: a (1 photos)');
        expect(stderr).toContain('Folder [2/2]: b (1 photos)');
        expect(report).toMatchObject({ schema: 'catalogue-release-tree-v1', complete: true, exitCode: 0, count: 2, released: 2 });

        // A later folder whose output is not a release run refuses before running; the tree throws as it did before.
        const second = await tree(['a/one.jpg', 'b/two.jpg']);
        await mkdir(join(second.out, 'b'), { recursive: true });
        await writeFile(join(second.out, 'b', 'stray.txt'), 'x');
        await expect(runCatalogueRelease({ ...second, recursive: true, jobs: 1, concurrency: 1 }, { prepare: prepareAll, method: vi.fn() }))
          .rejects.toThrow();
        await expect(readFile(join(second.out, RELEASE_TREE_REPORT), 'utf8')).rejects.toThrow();
      } finally {
        errSpy.mockRestore();
      }
    });
  });
});

describe('release.smaller', () => {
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
        prepared('d.jpg', 'held', ['qualification:enlargement'])];
      const report = combineReleaseReport(rows, [
        method('b.jpg', 'written', [], { fallback: 'smaller-frame', outputWidth: 1200, outputHeight: 1200 }),
        // keep-size on the full frame: not enlarged, so the product shows smaller than the margin asks.
        method('c.jpg', 'written', [], { fallback: 'keep-size', outputWidth: 2000, outputHeight: 2000, outputFill: 0.534 }),
        method('d.jpg', 'needs-check', ['source-enlargement-required']),
      ], undefined, [], undefined, frame);
      expect(report).toMatchObject({ count: 4, released: 3, held: 1, releasedSmaller: 2, exitCode: 2 });
      expect(report.rows[1]).toMatchObject({ status: 'released', route: 'method', outputs: [{ path: 'method/b.jpg.png' }],
        smaller: { width: 1200, height: 1200, note: 'released at 1200x1200, smaller than the 2000x2000 frame: source too small' } });
      expect(report.rows[2]?.smaller).toEqual({ width: 2000, height: 2000,
        note: 'released in the 2000x2000 frame at native scale, not enlarged (product spans 53% of it): source too small' });
      expect(report.rows[0]).not.toHaveProperty('smaller');
      expect(releaseSummaryText(report, '/r/report.json').split('\n')).toEqual([
        'Release complete: 3 of 4 photos released (2 released smaller: source too small), 1 held.',
        '  held 1: source-too-small', 'Report: /r/report.json (exit 2)']);
      const tree = combineReleaseTree([{ folder: '', report }, { folder: 'x', report }], []);
      expect(tree.releasedSmaller).toBe(4);
      expect(releaseTreeSummaryText(tree, '/r/t.json').split('\n')[0])
        .toBe('Release complete: 6 of 8 photos released in 2 folder(s) (4 released smaller: source too small), 2 held.');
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
});

describe('releasePersonCheck', () => {
  const SIZE = 64;
  const source = { width: SIZE, height: SIZE, rgba: new Uint8Array(SIZE * SIZE * 4).fill(255) };
  /** A square mask on the 64x64 grid (the working grid equals the source below 768 px). */
  function square(x0: number, y0: number, x1: number, y1: number): Uint8Array {
    const mask = new Uint8Array(SIZE * SIZE);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[y * SIZE + x] = 255;
    return mask;
  }
  const product = square(16, 16, 48, 48);
  function ports(people: Uint8Array | null, sam?: boolean | null | 'throws', object = true) {
    const segmentPeople = vi.fn(async () => people);
    const segmentObject = vi.fn(async () => ({ width: SIZE, height: SIZE, alpha: product }));
    const samSeesPerson = vi.fn(async () => { if (sam === 'throws') throw new Error('sam down'); return sam ?? null; });
    const built: ReleasePersonPorts = { segmentPeople, ...(object ? { segmentObject } : {}), ...(sam !== undefined ? { samSeesPerson } : {}) };
    return { built, segmentPeople, segmentObject, samSeesPerson };
  }

  describe('release person check', () => {
    it('leaves a photo with no person mask untouched and loads nothing else', async () => {
      for (const people of [null, new Uint8Array(SIZE * SIZE)]) {
        const stub = ports(people, false);
        expect(await readReleasePerson(source, stub.built)).toEqual({ verdict: 'clear' });
        expect(stub.segmentPeople).toHaveBeenCalledTimes(1);
        expect(stub.segmentObject).not.toHaveBeenCalled();
        expect(stub.samSeesPerson).not.toHaveBeenCalled();
      }
    });
    it('sets aside a person mask lying on the product when SAM 3.1 confidently sees no person', async () => {
      const stub = ports(square(20, 20, 44, 44), false);
      const reading = await readReleasePerson(source, stub.built);
      expect(reading).toMatchObject({ verdict: 'set-aside', samSeesPerson: false });
      expect(stub.samSeesPerson).toHaveBeenCalledTimes(1);
      expect(releasePersonHoldReason(reading)).toBeNull();
    });
    it('holds a person on the product when SAM sees one, cannot say, fails or is not installed, without the object model', async () => {
      for (const sam of [true, null, 'throws', undefined] as const) {
        const stub = ports(square(20, 20, 44, 44), sam);
        const reading = await readReleasePerson(source, stub.built);
        expect(reading.verdict, String(sam)).toBe('person');
        expect(releasePersonHoldReason(reading)).toBe(LIFESTYLE_SOURCE_HOLD);
        expect(stub.segmentObject).not.toHaveBeenCalled();
      }
    });
    it('holds a person beside the product even when SAM sees none (a hand holding a mug)', async () => {
      const stub = ports(square(0, 0, 30, 64), false);
      expect(await readReleasePerson(source, stub.built)).toMatchObject({ verdict: 'person', samSeesPerson: false });
      expect(stub.segmentObject).toHaveBeenCalledTimes(1);
    });
    it('sets aside a speck off the product only when SAM confidently sees no person', async () => {
      const speck = square(0, 0, 4, 4); // 16 of 4096 pixels: 0.4% of the frame, beside the product
      const stub = ports(speck, false);
      expect(await readReleasePerson(source, stub.built)).toMatchObject({ verdict: 'set-aside', samSeesPerson: false });
      expect(stub.segmentObject).not.toHaveBeenCalled();
      for (const sam of [true, null, undefined] as const) expect((await readReleasePerson(source, ports(speck, sam).built)).verdict).toBe('person');
      // A small hand beside the product (above the speck share) is still held.
      expect((await readReleasePerson(source, ports(square(0, 0, 8, 8), false).built)).verdict).toBe('person');
    });
    it('holds a person mask when the object model is off (no product to measure it against)', async () => {
      const stub = ports(square(20, 20, 44, 44), false, false);
      expect(await readReleasePerson(source, stub.built)).toMatchObject({ verdict: 'person' });
      expect(stub.samSeesPerson).not.toHaveBeenCalled();
    });
    it('holds a photo the check could not read', () => {
      expect(releasePersonHoldReason({ verdict: 'unavailable', error: 'x' })).toBe('person-check-unavailable');
      expect(releasePersonHoldReason(undefined)).toBeNull();
    });
  });

  describe('SAM 3.1 person or animal question', () => {
    const answer = (masks: { mask: Uint8Array; score: number }[]) => ({ masks: masks.map(entry => ({ alpha8Base64: bytesToBase64(entry.mask), score: entry.score })) });
    const port = (byNoun: Record<string, ReturnType<typeof answer>>) => {
      const segment = vi.fn(async (request: { text?: string }) => byNoun[request.text ?? ''] ?? answer([]));
      return { segment, port: { segment } as unknown as MethodSamPort };
    };
    it('answers true only for a confident person or animal, false when it finds neither', async () => {
      const big = square(0, 0, 32, 32);
      const yes = port({ animal: answer([{ mask: big, score: 0.9 }]) });
      expect(await samSeesPersonOrAnimal(yes.port, source)).toBe(true);
      expect(yes.segment.mock.calls.map(([request]) => request.text)).toEqual(['person', 'animal']);
      expect(await samSeesPersonOrAnimal(port({ person: answer([{ mask: big, score: 0.3 }]) }).port, source)).toBe(false);
      expect(await samSeesPersonOrAnimal(port({}).port, source)).toBe(false);
    });
    it('cannot say when SAM fails', async () => {
      const failing = { segment: async () => { throw new Error('child exited'); } } as unknown as MethodSamPort;
      expect(await samSeesPersonOrAnimal(failing, source)).toBeNull();
    });
  });
});
