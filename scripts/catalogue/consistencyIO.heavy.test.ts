import { MARK_FRAME_REASON } from './consistencyMarks';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { writeSyntheticDng } from '@/lib/image/rawDng.testFixture';
import { batchDigest } from './batchJournal';
import { PersistentPhotoWorker } from './batchSupervisor';
import * as consistency from './consistency';
import { dryRunFixCatalogue, dryRunReportCatalogue, fixCatalogue, reportCatalogue, worker } from './consistencyIO';

const browser = vi.hoisted(() => ({ origin: '', close: vi.fn() }));
vi.mock('@playwright/test', () => ({
  chromium: { launch: vi.fn(async () => ({
    close: browser.close,
    newContext: async () => ({
      route: vi.fn(),
      newPage: async () => ({
        goto: async (url: string) => { browser.origin = new URL(url).origin; },
        evaluate: async (run: (value: unknown) => unknown, value: unknown) => run(value),
      }),
    }),
  })) },
}));

const size = { width: 64, height: 64 };
const inCapPolicy = { width: 50, height: 60, margin: 0.1 };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function photo(subject: number | [number, number, number], backdrop = 255) {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const value = x >= 12 && x < 40 && y >= 15 && y < 45 ? subject : backdrop;
      data.set(typeof value === 'number' ? [value, value, value, 255] : [...value, 255], (y * size.width + x) * 4);
    }
  }
  return { ...size, data };
}

function enlargementPng(size: number, height: number) {
  const data = new Uint8Array(size * size * 4).fill(255);
  const top = (size - height) / 2, left = (size - 160) / 2;
  for (let y = top; y < top + height; y++) {
    for (let x = left; x < left + 160; x++) data.set([70, 85, 100, 255], (y * size + x) * 4);
  }
  return encodeRgba8Png({ width: size, height: size, data });
}
const marketplacePolicy = { width: 1000, height: 1000, margin: 0.075 };
const pngDigest = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');

it('writes both candidates and exports only the small source for re-shoot', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-source-size-'));
  const input = join(root, 'input'), report = join(root, 'measure'), fix = join(root, 'fix');
  try {
    await mkdir(input);
    await writeFile(join(input, '01-small.png'), enlargementPng(320, 300));
    await writeFile(join(input, '02-large.png'), enlargementPng(1000, 544));
    await reportCatalogue(input, report, marketplacePolicy);
    const summary = await fixCatalogue(join(report, 'report.json'), fix);
    const manifest = JSON.parse(await readFile(join(fix, 'manifest.json'), 'utf8'));
    const triage = JSON.parse(await readFile(join(fix, 'triage.json'), 'utf8'));
    const [small, large] = manifest.rows;
    expect.soft(await pngDigest(join(fix, small.output))).toBe('a0b1421c8710089cddc3f44ec39f7e198cc69e50945bce8d4905c0522d4cc92e');
    expect.soft(await pngDigest(join(fix, large.output))).toBe('6a164bdbe3ff5baa75087013be2eb64e4a0824b797ae9da701472f79ad3d2f98');
    expect.soft(summary).toMatchObject({ needsCleanSource: 1, fixed: 2, skipped: 0, needsReview: 0, toneKept: 1 });
    expect.soft(small.operations).toMatchObject({ enlargement: small.operations.transform.scale });
    expect.soft(large.operations).toMatchObject({ enlargement: large.operations.transform.scale });
    expect.soft(triage.counts).toMatchObject({ 'needs-clean-source': 1, completed: 1, review: 0 });
    expect.soft(triage.rows).toEqual([
      expect.objectContaining({ photo: '01-small.png', status: 'needs-clean-source',
        reasons: expect.arrayContaining(small.withheld) }),
      expect.objectContaining({ photo: '02-large.png', status: 'completed' }),
    ]);
    const csv = (await readFile(join(fix, 'clean-source-requests.csv'), 'utf8')).trim().split('\n');
    expect(csv).toHaveLength(2);
    expect(csv[1]).toContain('"01-small.png"');
    expect(csv[1]).toContain('(needs-clean-source)');
    expect(csv[1]).not.toContain('02-large.png');
  } finally { await rm(root, { recursive: true, force: true }); }
}, 180_000);

it('preserves failure, abstention and additional review reasons around the enlargement grade', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-size-precedence-'));
  const input = join(root, 'input'), report = join(root, 'measure'), fix = join(root, 'fix');
  const originalReasons = ['vendor mark cannot stay at source scale: overlaps-product', 'Additional view evidence'];
  vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(async request => {
    const work = request as Parameters<typeof worker>[0];
    const answer = await worker(work);
    if (!work.target) return answer;
    const name = basename(work.source);
    if (name === 'failed.png') throw new Error('Image worker failed after correction');
    if (name === 'abstained.png') {
      answer.result.output = null;
      answer.result.status = 'skipped';
    }
    if (name === 'oversized.png') {
      answer.result.withheld.push(...originalReasons);
      answer.result.after!.width -= 1;
    }
    return answer;
  });
  try {
    await mkdir(input);
    for (const name of ['failed.png', 'abstained.png', 'oversized.png']) {
      await writeFile(join(input, name), enlargementPng(320, 300));
    }
    await reportCatalogue(input, report, marketplacePolicy);
    await fixCatalogue(join(report, 'report.json'), fix);
    const triage = JSON.parse(await readFile(join(fix, 'triage.json'), 'utf8'));
    expect(triage.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ photo: 'failed.png', status: 'failed' }),
      expect.objectContaining({ photo: 'abstained.png', status: 'abstained' }),
      expect.objectContaining({ photo: 'oversized.png', status: 'needs-clean-source', reasons: expect.arrayContaining([
        ...originalReasons, 'pixel-size', expect.stringContaining('(needs-clean-source)'),
      ]) }),
    ]));
  } finally { await rm(root, { recursive: true, force: true }); }
}, 180_000);

it('recomputes corrections cached before the size policy and reuses the new work on resume', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-size-resume-'));
  const input = join(root, 'input'), report = join(root, 'measure'), fix = join(root, 'fix');
  const reportPath = join(report, 'report.json'), journalPath = join(fix, 'rows.ndjson');
  const request = vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(work => worker(work as Parameters<typeof worker>[0]));
  try {
    await mkdir(input);
    await writeFile(join(input, 'small.png'), enlargementPng(320, 300));
    await reportCatalogue(input, report, marketplacePolicy);
    request.mockClear();
    await fixCatalogue(reportPath, fix);
    expect(request).toHaveBeenCalledTimes(1);
    const work = request.mock.calls[0]![0] as Parameters<typeof worker>[0];
    const row = JSON.parse((await readFile(journalPath, 'utf8')).trim());
    const outputPath = join(fix, row.result.output);
    const before = await pngDigest(outputPath);
    row.configSha256 = batchDigest({ ...work, markSet: undefined, source: undefined, out: undefined, expectedHash: undefined });
    delete row.result.operations.enlargement;
    row.result.grades.size = { confidence: 'high', applied: true, reason: 'Exact target dimensions on white background' };
    row.result.withheld = row.result.withheld.filter((reason: string) => !reason.endsWith('(needs-clean-source)'));
    row.reason = row.result.withheld.join('; ') || null;
    await writeFile(journalPath, JSON.stringify(row) + '\n');
    request.mockClear();
    const first = await fixCatalogue(reportPath, fix, true);
    expect.soft(request).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({ needsCleanSource: 1, fixed: 1, skipped: 0 });
    expect(await pngDigest(outputPath)).toBe(before);
    const csvPath = join(fix, 'clean-source-requests.csv');
    const csv = await readFile(csvPath, 'utf8');
    expect(csv.trim().split('\n')).toHaveLength(2);
    request.mockClear();
    expect(await fixCatalogue(reportPath, fix, true)).toEqual(first);
    expect(request).not.toHaveBeenCalled();
    expect(await readFile(csvPath, 'utf8')).toBe(csv);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 180_000);

function markedPhoto() {
  const width = 600, height = 600, data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 180; y < 420; y++) for (let x = 180; x < 420; x++) data.set([70, 85, 100, 255], (y * width + x) * 4);
  for (let y = 550; y < 580; y++) for (let x = 470; x < 580; x++) {
    if (y < 555 || y >= 575 || x % 18 < 9) data.set([35, 65, 95, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

it('transports learned sets to Fix workers and records native placement with product-only remeasurement', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-mark-fix-'));
  const input = join(root, 'input'), report = join(root, 'report'), out = join(root, 'fix');
  const request = vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(work => worker(work as Parameters<typeof worker>[0]));
  try {
    await mkdir(input);
    for (let i = 0; i < 3; i++) await writeFile(join(input, i + '.png'), encodeRgba8Png(markedPhoto()));
    await reportCatalogue(input, report, { width: 1000, height: 1000, margin: 0.1 });
    expect(request.mock.calls.every(([work]) => !(work as Parameters<typeof worker>[0]).markSet)).toBe(true);
    request.mockClear();
    const result = await fixCatalogue(join(report, 'report.json'), out);
    expect(result).toMatchObject({ images: 3, fixed: 3, needsReview: 0 });
    expect(request.mock.calls).toHaveLength(3);
    expect(request.mock.calls.every(([work]) => (work as Parameters<typeof worker>[0]).markSet?.photos === 3)).toBe(true);
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'));
    for (const row of manifest.rows) {
      expect(row.marks).toHaveLength(1);
      expect(row.marks[0]).toMatchObject({ outcome: 'placed', corner: 'bottom-right' });
      expect(row.afterFlags.map((flag: consistency.Finding) => flag.metric)).not.toContain('subject-position');
      expect(row.afterFlags.map((flag: consistency.Finding) => flag.metric)).not.toContain('subject-fill');
    }
    request.mockClear();
    await fixCatalogue(join(report, 'report.json'), out, true);
    expect(request).not.toHaveBeenCalled();
    const journalPath = join(out, 'rows.ndjson');
    const lines = (await readFile(journalPath, 'utf8')).trim().split('\n').map(line => ({ ...JSON.parse(line), configSha256: '0'.repeat(64) }));
    await writeFile(journalPath, lines.map(row => JSON.stringify(row)).join('\n') + '\n');
    await fixCatalogue(join(report, 'report.json'), out, true);
    expect(request).toHaveBeenCalledTimes(3);
  } finally { await rm(root, { recursive: true, force: true }); }
});


it('triages detached side-content clipping from the actual worker and retains baseline PNG bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-content-frame-'));
  const input = join(root, 'input'), report = join(root, 'report'), out = join(root, 'fix');
  const request = vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(work => worker(work as Parameters<typeof worker>[0]));
  try {
    await mkdir(input);
    const image = markedPhoto();
    for (let y = 300; y < 304; y++) for (let x = 470; x < 530; x++) {
      if (x % 10 < 5) image.data.set([35, 65, 95, 255], (y * 600 + x) * 4);
    }
    for (let i = 0; i < 3; i++) await writeFile(join(input, i + '.png'), encodeRgba8Png(image));
    await reportCatalogue(input, report, { width: 1000, height: 1000, margin: 0.1 });
    request.mockClear();
    const result = await fixCatalogue(join(report, 'report.json'), out);
    expect(result).toMatchObject({ images: 3, fixed: 3, needsReview: 3 });
    expect(request).toHaveBeenCalledTimes(3);
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'));
    const triage = JSON.parse(await readFile(join(out, 'triage.json'), 'utf8'));
    for (const row of manifest.rows) {
      expect(row.withheld).toContain(MARK_FRAME_REASON);
      expect(row.marks[0]).toMatchObject({ applied: false, outcome: 'clips-content', frameCheck: { newlyClippedPixels: 120 } });
      expect(triage.rows.find((item: { photo: string }) => item.photo === row.path).status).toBe('review');
    }
    for (const [work] of request.mock.calls) {
      const baseline = await worker({ ...work as Parameters<typeof worker>[0], markSet: undefined });
      expect(manifest.rows.find((row: { path: string }) => row.path === basename((work as Parameters<typeof worker>[0]).source)).outputSha256)
        .toBe(baseline.result.outputSha256);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

const runCli = promisify(execFile);
async function runConsistencyCli(args: string[]) {
  try {
    const result = await runCli(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/consistencyCli.ts', ...args], { timeout: 30_000 });
    return { ...result, code: 0 };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    if (typeof failure.code !== 'number' || failure.stdout === undefined || failure.stderr === undefined) throw error;
    return { stdout: failure.stdout, stderr: failure.stderr, code: failure.code };
  }
}

it('keeps PNG/JPEG default unchanged while admitting WebP and DNG via opt-in formats and supporting --dry-run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-formats-dryrun-'));
  const input = join(root, 'input');
  const defaultReport = join(root, 'default-report');
  const webpReport = join(root, 'webp-report');
  const webpFix = join(root, 'webp-fix');
  const allReport = join(root, 'all-report');
  const allFix = join(root, 'all-fix');
  const request = vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(work => worker(work as Parameters<typeof worker>[0]));
  try {
    await mkdir(input);
    await writeFile(join(input, 'a.png'), encodeRgba8Png(photo(90)));
    await writeFile(join(input, 'b.webp'), await readFile(resolve('native/colour-wasm/testdata/webp-lossy.webp')));
    await writeFile(join(input, 'c.dng'), writeSyntheticDng({
      patches: [[245, 245, 245], [70, 70, 70], [70, 70, 70], [245, 245, 245]],
      columns: 2,
      patchSize: 16,
    }).bytes);
    await writeFile(join(input, 'd.avif'), 'not-decoded');
    await writeFile(join(input, 'notes.txt'), 'readme');
    await writeFile(join(input, '.DS_Store'), 'junk');

    // Dry-run does not create --out or launch workers and reports matched + skipped counts.
    const dryDefaultOut = join(root, 'dry-default-out');
    const dryDefault = await dryRunReportCatalogue(input, dryDefaultOut, inCapPolicy);
    expect(dryDefault).toMatchObject({
      dryRun: true,
      mode: 'report',
      formats: 'png-jpeg',
      images: 1,
      skippedCount: 4,
      skippedByReason: { 'unsupported-format': 3, 'not-an-image': 1 },
    });
    expect(dryDefault.files.map(file => file.path)).toEqual(['a.png']);
    await expect(readFile(join(dryDefaultOut, 'report.json'))).rejects.toMatchObject({ code: 'ENOENT' });

    const dryWebp = await dryRunReportCatalogue(input, join(root, 'dry-webp-out'), inCapPolicy, 'product-groups', false, undefined, undefined, 'webp');
    expect(dryWebp.files.map(file => file.path)).toEqual(['a.png', 'b.webp']);
    expect(dryWebp.skippedByReason).toEqual({ 'unsupported-format': 2, 'not-an-image': 1 });

    const dryAll = await dryRunReportCatalogue(input, join(root, 'dry-all-out'), inCapPolicy, 'product-groups', false, undefined, undefined, 'all');
    expect(dryAll.files.map(file => file.path)).toEqual(['a.png', 'b.webp', 'c.dng']);
    expect(dryAll.skippedByReason).toEqual({ 'unsupported-format': 1, 'not-an-image': 1 });
    expect(request).not.toHaveBeenCalled();

    // Default report omits inputFormats from report.json (byte-identical schema).
    await reportCatalogue(input, defaultReport, inCapPolicy);
    const defaultJson = JSON.parse(await readFile(join(defaultReport, 'report.json'), 'utf8')) as Record<string, unknown>;
    expect(defaultJson).not.toHaveProperty('inputFormats');
    expect((defaultJson.rows as { path: string }[]).map(row => row.path)).toEqual(['a.png']);

    // Opt-in webp report -> fix works end to end without failing on .webp in fixCatalogue.
    await reportCatalogue(input, webpReport, inCapPolicy, 'product-groups', false, false, undefined, undefined, 1, 'webp');
    const webpJson = JSON.parse(await readFile(join(webpReport, 'report.json'), 'utf8')) as { inputFormats?: string; rows: { path: string; error: string | null }[] };
    expect(webpJson.inputFormats).toBe('webp');
    expect(webpJson.rows.map(row => [row.path, row.error])).toEqual([['a.png', null], ['b.webp', null]]);
    const webpFixSummary = await fixCatalogue(join(webpReport, 'report.json'), webpFix, false, 1);
    expect(webpFixSummary).toMatchObject({ images: 2, fixed: 2, skipped: 0 });

    // Opt-in all formats report -> dryRunFix -> fix works for PNG + WebP + DNG.
    await reportCatalogue(input, allReport, inCapPolicy, 'product-groups', false, false, undefined, undefined, 1, 'all');
    const dryFixOut = join(root, 'dry-fix-out');
    const dryFix = await dryRunFixCatalogue(join(allReport, 'report.json'), dryFixOut);
    expect(dryFix).toMatchObject({ dryRun: true, mode: 'fix', formats: 'all', images: 3, staleCount: 0, skippedCount: 2 });
    await expect(readFile(join(dryFixOut, 'manifest.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    const allFixSummary = await fixCatalogue(join(allReport, 'report.json'), allFix, false, 1);
    expect(allFixSummary).toMatchObject({ images: 3, fixed: 3, skipped: 0 });

    // Tampered inputFormats in report.json is rejected.
    const badReport = join(root, 'bad-report.json');
    await writeFile(badReport, JSON.stringify({ ...webpJson, inputFormats: 'bogus' }));
    await expect(fixCatalogue(badReport, join(root, 'bad-fix'))).rejects.toThrow('Invalid input formats');

    // CLI --dry-run and format flags.
    const cliDryOut = join(root, 'cli-dry-out');
    const cliDry = await runConsistencyCli(['--input', input, '--out', cliDryOut, '--formats', 'all', '--dry-run']);
    expect(cliDry.code, cliDry.stderr).toBe(0);
    expect(JSON.parse(cliDry.stdout)).toMatchObject({ dryRun: true, mode: 'report', formats: 'all', images: 3, skippedCount: 2 });
    await expect(readFile(join(cliDryOut, 'report.json'))).rejects.toMatchObject({ code: 'ENOENT' });

    const cliFixDry = await runConsistencyCli(['--report', join(allReport, 'report.json'), '--out', join(root, 'cli-fix-dry'), '--dry-run']);
    expect(cliFixDry.code, cliFixDry.stderr).toBe(0);
    expect(JSON.parse(cliFixDry.stdout)).toMatchObject({ dryRun: true, mode: 'fix', formats: 'all', images: 3, staleCount: 0 });

    const conflict = await runConsistencyCli(['--input', input, '--out', join(root, 'bad-out'), '--include-webp', '--formats', 'all', '--dry-run']);
    expect(conflict.code).toBe(1);
    expect(conflict.stderr).toContain('Cannot combine --include-webp with --formats');

    const badDry = await runConsistencyCli(['--input', input, '--out', join(root, 'bad-out-2'), '--remove-shared-overlay', '--dry-run']);
    expect(badDry.code).toBe(1);
    expect(badDry.stderr).toContain('--dry-run is supported only');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);
