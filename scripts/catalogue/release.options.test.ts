import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { learnBrandMarks, serializeBrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseListings } from './identity';
import { createMethodFile } from './methodCreate';
import { STALE_METHOD_FILE } from './methodSubjectAdmission';
import type { ImageRow } from './report';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import type { PaidOutlineOutcome } from './paidOutline';
import { parseReleaseArgs, planCatalogueRelease, runCatalogueRelease } from './release';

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
