import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rename, writeFile, symlink, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it, vi } from 'vitest';
import { PNG } from 'pngjs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { TONE_KEPT_FOLDER_UNVERIFIED } from '@/lib/marketplace/toneMatch';
import { PersistentPhotoWorker } from './batchSupervisor';
import { reportCatalogue, fixCatalogue, worker } from './consistencyIO';

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

async function fixture(background = [255, 255, 255]) {
  const root = await mkdtemp(join(tmpdir(), 'consistency-')), input = join(root, 'input');
  await mkdir(join(input, 'product-a'), { recursive: true });
  await mkdir(join(input, 'product-b'));
  for (const [path, colour] of [['product-a/1.png', 80], ['product-a/2.png', 120], ['product-b/1.png', 140]] as const) {
    const data = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) data.set([...background, 255], i * 4);
    for (let y = 15; y < 45; y++) for (let x = 12; x < 40; x++) data.set([colour, 40, 60, 255], (y * 64 + x) * 4);
    await writeFile(join(input, path), encodeRgba8Png({ width: 64, height: 64, data }));
  }
  return { root, input };
}
const policy = { width: 80, height: 100, margin: 0.1 };

async function consistencyCli(args: string[], code = 0) {
  const result = await promisify(execFile)(process.execPath,
    ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/consistencyCli.ts', ...args], { timeout: 75_000 })
    .then(result => ({ ...result, code: 0 }), (error: { code: number; stdout: string; stderr: string }) => error);
  expect(result.code, result.stderr || result.stdout).toBe(code);
  return result;
}

it('exits two for clean-source requests and zero only under report-and-continue', async () => {
  const { root, input } = await fixture();
  const report = join(root, 'report'), output = join(root, 'fixed');
  const measureArgs = ['--input', join(input, 'product-b')];
  try {
    await consistencyCli([...measureArgs, '--out', report, '--width', '80', '--height', '100']);
    const fixArgs = ['--report', join(report, 'report.json'), '--out', output];
    const refused = await consistencyCli(fixArgs, 2);
    expect(JSON.parse(refused.stdout)).toMatchObject({ fixed: 1, skipped: 0, needsReview: 0, needsCleanSource: 1 });
    const triagePath = join(output, 'triage.json'), csvPath = join(output, 'clean-source-requests.csv');
    const triage = await readFile(triagePath, 'utf8'), csv = await readFile(csvPath, 'utf8');
    const manifest = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8'));
    const candidate = join(output, manifest.rows[0].output), bytes = await readFile(candidate);
    for (const [mode, exit] of [['fail', 2], ['report-and-continue', 0]] as const) {
      const again = await consistencyCli([...fixArgs, '--resume', '--on-error', mode], exit);
      expect(again.stdout).toBe(refused.stdout);
      expect(await readFile(triagePath, 'utf8')).toBe(triage);
      expect(await readFile(csvPath, 'utf8')).toBe(csv);
      expect(await readFile(candidate)).toEqual(bytes);
    }
    const allowed = join(root, 'allowed');
    await consistencyCli([...measureArgs, '--out', allowed, '--width', '50', '--height', '50']);
    const control = await consistencyCli(['--report', join(allowed, 'report.json'), '--out', join(root, 'allowed-fixed')]);
    expect(JSON.parse(control.stdout)).toMatchObject({ fixed: 1, skipped: 0, needsReview: 0, needsCleanSource: 0 });
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);

it('exits zero for white studio candidates while retaining their partial correction and folder evidence', async () => {
  const { root, input } = await fixture();
  const report = join(root, 'report'), fixed = join(root, 'fixed');
  try {
    await rename(join(input, 'product-b', '1.png'), join(input, 'SKU_1.png'));
    const measure = await consistencyCli(['--input', input, '--out', report, '--width', '80', '--height', '100']);
    const fix = await consistencyCli(['--report', join(report, 'report.json'), '--out', fixed]);
    expect(JSON.parse(measure.stdout)).toMatchObject({ images: 3, errors: 0, unverifiedViews: 0, unverifiedFolders: 1 });
    expect(JSON.parse(measure.stdout).flags).toBeGreaterThan(0);
    expect(JSON.parse(fix.stdout)).toMatchObject({ images: 3, fixed: 3, fully: 0, partial: 3, skipped: 0,
      withheld: 0, toneKept: 3, needsReview: 0, unverifiedFolders: 1 });
    const manifest = JSON.parse(await readFile(join(fixed, 'manifest.json'), 'utf8'));
    expect(manifest.rows).toEqual([
      expect.objectContaining({ path: 'SKU_1.png', status: 'corrected-partly', withheld: expect.arrayContaining(['tone kept: no comparable photos']) }),
      ...['1.png', '2.png'].map(path => expect.objectContaining({ path: 'product-a/' + path, status: 'corrected-partly',
        withheld: expect.arrayContaining([TONE_KEPT_FOLDER_UNVERIFIED]) })),
    ]);
    expect(JSON.parse(await readFile(join(fixed, 'triage.json'), 'utf8')).counts).toMatchObject({ completed: 3, review: 0 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it('exits two for a view approval mismatch even when a candidate is written', async () => {
  const { root, input } = await fixture();
  const report = join(root, 'report'), mapping = join(root, 'views.json'), fix = join(root, 'fix');
  try {
    const path = 'product-a/1.png';
    const otherHash = createHash('sha256').update(await readFile(join(input, 'product-a/2.png'))).digest('hex');
    await writeFile(mapping, JSON.stringify({ schema: 'catalogue-comparable-views-v1', labels: [
      { path, view: 'front', finish: 'matte', sourceSha256: otherHash },
    ] }));
    const reportArgs = ['--input', input, '--out', report, '--width', '80', '--height', '100', '--comparable-views', mapping];
    const fixArgs = ['--report', join(report, 'report.json'), '--out', fix];
    for (const [args, summary] of [
      [reportArgs, { errors: 0, unverifiedViews: 1, unverifiedFolders: 1 }],
      [fixArgs, { fixed: 3, skipped: 0, needsReview: 1, toneKept: 2, unverifiedFolders: 1 }],
    ] as const) {
      const fail = await consistencyCli([...args, '--on-error', 'fail'], 2);
      const continued = await consistencyCli([...args, '--resume', '--on-error', 'report-and-continue']);
      expect(JSON.parse(fail.stdout)).toMatchObject(summary);
      expect(continued.stdout).toBe(fail.stdout);
    }
    const triage = JSON.parse(await readFile(join(fix, 'triage.json'), 'utf8'));
    expect(triage.counts).toMatchObject({ completed: 2, review: 1 });
    expect(triage.rows).toContainEqual(expect.objectContaining({ photo: path, status: 'review' }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

function expectClosedWorkers(count: number) {
  const children = vi.mocked(spawn).mock.results.filter(result => result.type === 'return').map(result => result.value);
  expect(children).toHaveLength(count);
  for (const child of children) {
    expect(child.pid).toBeDefined();
    expect(() => process.kill(child.pid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  }
}

it('writes identical ordered artifacts with one and three workers despite uneven image delays', async () => {
  const { root, input } = await fixture();
  const report = join(root, 'report'), fixed = join(root, 'fixed');
  const reportPath = join(report, 'report.json');
  const request = PersistentPhotoWorker.prototype.request;
  let active = 0, peak = 0;
  const finished: string[] = [];
  let releaseThird = null as (() => void) | null;
  const thirdFinished = new Promise<void>(resolve => { releaseThird = resolve; });
  let reorder = false;
  const dispatch = vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(async function (this: PersistentPhotoWorker<unknown, unknown>, work) {
    const { id } = work as Parameters<typeof worker>[0];
    peak = Math.max(peak, ++active);
    try {
      const result = await request.call(this, work);
      await delay((Math.imul(Number(id) + 3, 2654435761) >>> 0) % 83);
      if (reorder && id === '000000' && peak > 1) await thirdFinished;
      finished.push(id);
      return result;
    } finally {
      active--;
      if (reorder && id === '000002') releaseThird?.();
    }
  });
  try {
    vi.mocked(spawn).mockClear();
    await reportCatalogue(input, report, policy, 'product-groups', false, false, undefined, undefined, 1);
    await fixCatalogue(reportPath, fixed, false, 1);
    expectClosedWorkers(2);
    expect(peak).toBe(1);
    await rename(report, report + '-serial');
    await rename(fixed, fixed + '-serial');

    vi.mocked(spawn).mockClear();
    peak = 0;
    finished.length = 0;
    reorder = true;
    await reportCatalogue(input, report, policy, 'product-groups', false, false, undefined, undefined, 3);
    expect(peak).toBe(3);
    expect(finished.indexOf('000002')).toBeLessThan(finished.indexOf('000000'));
    reorder = false;
    peak = 0;
    await fixCatalogue(reportPath, fixed, false, 3);
    expect(peak).toBe(3);
    expectClosedWorkers(6);

    for (const [dir, artifact] of [[report, 'report.json'], [fixed, 'manifest.json']] as const) {
      const files = [artifact, 'contact-sheet.html', 'triage.html', 'triage.json'];
      for (const subdir of ['previews', 'images']) {
        const pngs = (await readdir(join(dir, subdir))).sort();
        expect(pngs).toEqual((await readdir(join(dir + '-serial', subdir))).sort());
        files.push(...pngs.map(png => join(subdir, png)));
      }
      for (const path of files) {
        expect(await readFile(join(dir, path)), path).toEqual(await readFile(join(dir + '-serial', path)));
      }
    }
  } finally {
    dispatch.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it('rejects an environment error and closes all started workers in both stages', async () => {
  const { root, input } = await fixture();
  const request = PersistentPhotoWorker.prototype.request;
  const error = Object.assign(new Error('Volume is full'), { code: 'ENOSPC' });
  async function failFirst(this: PersistentPhotoWorker<unknown, unknown>, work: unknown) {
    const result = await request.call(this, work);
    if ((work as Parameters<typeof worker>[0]).id === '000000') throw error;
    return result;
  }
  const dispatch = vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(failFirst);
  try {
    vi.mocked(spawn).mockClear();
    await expect(reportCatalogue(input, join(root, 'failed-report'), policy, 'product-groups', false, false, undefined, undefined, 3))
      .rejects.toBe(error);
    expectClosedWorkers(3);

    dispatch.mockRestore();
    await reportCatalogue(input, join(root, 'report'), policy);
    vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(failFirst);
    vi.mocked(spawn).mockClear();
    await expect(fixCatalogue(join(root, 'report', 'report.json'), join(root, 'failed-fix'), false, 3)).rejects.toBe(error);
    expectClosedWorkers(3);
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it('rejects worker counts outside the supported integer range at CLI entry', async () => {
  const cli = promisify(execFile);
  for (const count of ['0', '17', '1.5']) {
    await expect(cli(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/consistencyCli.ts',
      '--report', 'missing.json', '--out', 'unused', '--concurrency', count])).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining('--concurrency must be an integer from 1 to 16'),
    });
  }
});

it('withholds a content-bound view when a different image takes its path', async () => {
  const { root, input } = await fixture();
  const front = 'product-a/1.png', peer = 'product-a/2.png', side = 'product-b/1.png';
  const mapping = join(root, 'views.json'), out = join(root, 'report');
  // Run the real measure/fix worker locally so the approval invariant does not depend on child startup time.
  const dispatch = vi.spyOn(PersistentPhotoWorker.prototype, 'request')
    .mockImplementation(work => worker(work as Parameters<typeof worker>[0]));
  try {
    const labels = await Promise.all([front, peer].map(async path => ({
      path, view: 'front', finish: 'painted',
      sourceSha256: createHash('sha256').update(await readFile(join(input, path))).digest('hex'),
    })));
    const boundFile = JSON.stringify({ schema: 'catalogue-comparable-views-v1', labels });
    await writeFile(mapping, boundFile);
    const initial = join(root, 'initial');
    const verified = await reportCatalogue(input, initial, policy, 'product-groups', false, false, mapping);
    expect(verified.comparableViews?.eligiblePairs).toBe(1);
    await writeFile(join(input, front), await readFile(join(input, side)));
    await writeFile(mapping, JSON.stringify(labels.map(({ path, view, finish }) => ({ path, view, finish }))));
    const legacy = await reportCatalogue(input, join(root, 'legacy'), policy, 'product-groups', false, false, mapping);
    expect(legacy.comparableViews?.eligiblePairs).toBe(1);

    await writeFile(mapping, boundFile);
    const bound = await reportCatalogue(input, out, policy, 'product-groups', false, false, mapping);
    expect(bound.comparableViews?.eligiblePairs).toBe(0);
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
    expect(report.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: front, comparableView: null, comparableViewApproval: expect.objectContaining({ status: 'source-mismatch' }) }),
      expect.objectContaining({ path: peer, comparableView: 'front/painted', comparableViewApproval: expect.objectContaining({ status: 'verified' }) }),
    ]));
    await fixCatalogue(join(out, 'report.json'), join(root, 'fixed'));
    const manifest = JSON.parse(await readFile(join(root, 'fixed', 'manifest.json'), 'utf8'));
    expect(manifest.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: front, operations: expect.objectContaining({ exposureEv: 0 }),
        comparableViewApproval: expect.objectContaining({ status: 'source-mismatch' }) }),
    ]));
    const staleOut = join(root, 'stale');
    const stale = await fixCatalogue(join(initial, 'report.json'), staleOut);
    expect(stale.comparableViews?.eligiblePairs).toBe(0);
    const staleManifest = JSON.parse(await readFile(join(staleOut, 'manifest.json'), 'utf8'));
    expect(staleManifest.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: front, comparableView: null, output: null,
        comparableViewApproval: expect.objectContaining({ status: 'source-changed-after-analysis' }) }),
      expect.objectContaining({ path: peer, operations: expect.objectContaining({ exposureEv: 0 }) }),
    ]));
    for (const path of [peer, side]) {
      const outputSha = (rows: Array<{ path: string; outputSha256: string }>) => rows.find(row => row.path === path)?.outputSha256;
      expect(outputSha(staleManifest.rows)).toBe(outputSha(manifest.rows));
    }
  } finally {
    dispatch.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

interface CaptureReport {
  sets: unknown;
  backdropTarget: unknown;
  rows: { path: string; captureIdentity?: string }[];
}
interface ReferenceCounts { rowCount: number; captureCount: number; comparablePeerCount: number }
interface FixedCaptureRow { path: string; output: string | null; outputSha256: string | null; operations: unknown; anchorAdjustment?: unknown }

it.each([false, true])('keeps independent output bytes with re-encoded copies and resume (hardware=%s)', async hardware => {
  const { root, input } = await fixture([241, 237, 233]);
  const photo = 'product-a/2.png';
  const original = await readFile(join(input, photo));
  const decoded = PNG.sync.read(original);
  const reencoded = PNG.sync.write(decoded, { deflateLevel: 0 });
  expect(reencoded.equals(original)).toBe(false);
  const paint = PNG.sync.read(original);
  for (let y = 15; y < 45; y++) for (let x = 12; x < 40; x++) paint.data[(y * 64 + x) * 4]++;
  const detail = { width: 63, height: 64, data: Buffer.concat(Array.from({ length: 64 }, (_, y) => decoded.data.subarray(y * 256, y * 256 + 252))) };
  const rear = PNG.sync.read(original);
  rear.data[(20 * 64 + 25) * 4 + 1] = 130;
  await writeFile(join(input, 'product-a/paint.png'), PNG.sync.write(paint));
  await writeFile(join(input, 'product-a/detail.png'), encodeRgba8Png(detail));
  await writeFile(join(input, 'product-a/rear.png'), PNG.sync.write(rear));
  const measurement = join(root, 'measure'), output = join(root, 'fix');
  const readReport = (name: string) => readFile(join(root, name, 'report.json'), 'utf8').then(bytes => JSON.parse(bytes) as CaptureReport);
  const readReferences = (name: string) => readFile(join(root, name, 'tone-references.json'), 'utf8').then(bytes => JSON.parse(bytes) as ReferenceCounts);
  const readManifest = (name: string) => readFile(join(root, name, 'manifest.json'), 'utf8').then(bytes => JSON.parse(bytes) as { rows: FixedCaptureRow[] });
  const signature = (row: FixedCaptureRow) => [row.outputSha256, row.operations, row.anchorAdjustment];
  try {
    await reportCatalogue(input, measurement, policy, 'product-groups', hardware);
    const first = await readReport('measure');
    const firstReferences = await readReferences('measure');
    expect(firstReferences).toMatchObject({ rowCount: 6, captureCount: 6 });
    await fixCatalogue(join(measurement, 'report.json'), output);
    const baseline = await readManifest('fix');
    for (let i = 0; i < 4; i++) await writeFile(join(input, 'product-a', `0-copy-${i}.png`), reencoded);
    for (const [measured, fixed, resume] of [['measure', 'fix', true], ['fresh-measure', 'fresh-fix', false]] as const) {
      await reportCatalogue(input, join(root, measured), policy, 'product-groups', hardware, resume);
      const report = await readReport(measured);
      expect(await readReferences(measured)).toEqual({ ...firstReferences, rowCount: 10 });
      expect(report.sets).toEqual(first.sets);
      expect(report.backdropTarget).toEqual(first.backdropTarget);
      if (hardware) {
        const capture = report.rows.find(row => row.path === photo)!.captureIdentity;
        expect(capture).toBeDefined();
        expect(report.rows.filter(row => row.captureIdentity === capture)).toHaveLength(5);
      }
      await fixCatalogue(join(root, measured, 'report.json'), join(root, fixed), resume);
      const result = await readManifest(fixed);
      expect(result.rows.every(row => row.output)).toBe(true);
      expect(new Set(result.rows.map(row => row.output)).size).toBe(10);
      for (const row of baseline.rows) expect(signature(result.rows.find(other => other.path === row.path)!)).toEqual(signature(row));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it('accepts an explicit view and finish sidecar through the CLI and carries its targets through fix', async () => {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-comparable-'));
  const input = join(root, 'input'), mapping = join(root, 'views.json');
  const report = join(root, 'report'), fixed = join(root, 'fixed'), legacy = join(root, 'legacy');
  const frames = [
    ['front', 'matte', 167, 224],
    ['front', 'matte', 186, 245],
    ['rear', 'matte', 77, 228],
    ['rear', 'matte', 92, 234],
    ['front', 'gloss', 141, 239],
    [null, null, 130, 215],
  ] as const;
  const pathFor = (i: number) => 'SKU_0' + (i + 1) + '.png';
  const cli = (...args: string[]) => promisify(execFile)(process.execPath,
    ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/consistencyCli.ts', ...args], { timeout: 75_000 });
  const measureArgs = (out: string) => ['--input', input, '--out', out, '--width', '96', '--height', '96'];
  try {
    await mkdir(input);
    for (const [i, [, , product, paper]] of frames.entries()) {
      const data = new Uint8Array(96 * 96 * 4);
      for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
        const value = x >= 24 && x < 72 && y >= 20 && y < 76 ? product : paper;
        data.set([value, value, value, 255], (y * 96 + x) * 4);
      }
      await writeFile(join(input, pathFor(i)), encodeRgba8Png({ width: 96, height: 96, data }));
    }
    await cli(...measureArgs(legacy));
    const rows = frames.flatMap(([view, finish], i) => view ? [{ path: pathFor(i), view, finish }] : []);
    const refused = [
      [[rows[0], { ...rows[0], view: 'rear' }], 'Duplicate comparable view source'],
      [[{ ...rows[0], finish: undefined }], 'Each comparable view needs'],
      [[{ ...rows[0], view: 'Front' }], 'Each comparable view needs'],
      [[{ ...rows[0], path: 'rear.jpg' }], 'Unknown comparable view source'],
    ] as const;
    for (const [metadata, stderr] of refused) {
      await writeFile(mapping, JSON.stringify(metadata));
      await expect(cli(...measureArgs(report), '--comparable-views', mapping)).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining(stderr) });
      expect(await readdir(root)).not.toContain('report');
    }
    await writeFile(mapping, JSON.stringify(rows));
    const measured = await cli(...measureArgs(report), '--comparable-views', mapping);
    expect(JSON.parse(measured.stdout).comparableViews).toEqual({ eligiblePairs: 2 });
    const legacyReport = JSON.parse(await readFile(join(legacy, 'report.json'), 'utf8'));
    const annotatedReport = JSON.parse(await readFile(join(report, 'report.json'), 'utf8'));
    expect(annotatedReport.backdropTarget).toEqual(legacyReport.backdropTarget);
    expect(annotatedReport.rows.map((row: { comparableView?: string }) => row.comparableView)).toEqual([
      'front/matte', 'front/matte', 'rear/matte', 'rear/matte', 'front/gloss', null,
    ]);
    const correction = await cli('--report', join(report, 'report.json'), '--out', fixed, '--on-error', 'report-and-continue');
    expect(JSON.parse(correction.stdout).comparableViews).toEqual({ eligiblePairs: 2, subjectCorrections: 4 });
    const manifest = JSON.parse(await readFile(join(fixed, 'manifest.json'), 'utf8'));
    const corrected = manifest.rows.map((row: { operations: { exposureEv: number } }, i: number) =>
      annotatedReport.rows[i].measurement.exposure + row.operations.exposureEv);
    expect(corrected[0]).toBeCloseTo(corrected[1], 6);
    expect(corrected[2]).toBeCloseTo(corrected[3], 6);
    expect(corrected[0] - corrected[2]).toBeGreaterThan(1);
    expect(manifest.rows.slice(-2).map((row: { operations: { exposureEv: number } }) => row.operations.exposureEv)).toEqual([0, 0]);

    const prepareOut = join(root, 'prepare'), spec = join(root, 'spec.json'), listings = join(root, 'listings.json');
    const presentation = JSON.parse(await readFile('scripts/catalogue/fixtures/shop-presentation.json', 'utf8'));
    await writeFile(spec, JSON.stringify({ ...presentation, mark: null, stages: { separation: 'marketplace-cpu', tone: 'match' } }));
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'sku', title: 'Product', images: frames.map((_, i) => ({ path: pathFor(i) })) }] }));
    const prepared = await promisify(execFile)(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/cli.ts',
      '--listings', listings, '--assets', input, '--spec', spec, '--out', prepareOut, '--local-only', '--on-error', 'report-and-continue',
      '--comparable-views', mapping], { timeout: 75_000 });
    expect(prepared.stdout).toContain('"eligiblePairs":2,"subjectCorrections":4');
    const tonePlan = JSON.parse(await readFile(join(prepareOut, 'tone-plan.json'), 'utf8'));
    expect(Object.keys(tonePlan.groups)).toHaveLength(2);
    expect(tonePlan.comparableViews[pathFor(5)]).toBeNull();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

it.each([false, true])('matches explicitly comparable captures by listing, view and finish in prepare (bound=%s)', async bound => {
  const root = await mkdtemp(join(tmpdir(), 'catalogue-listing-views-'));
  const assets = join(root, 'assets'), out = join(root, 'prepare');
  const listings = join(root, 'listings.json'), mapping = join(root, 'views.json'), spec = join(root, 'spec.json');
  const frames = [
    ['front-a.png', 'front', 'matte', 150],
    ['front-b.png', 'front', 'matte', 190],
    ['nested/supplier_1.png', 'front', 'matte', 160],
    ['rear.png', 'rear', 'matte', 100],
    ['gloss.png', 'front', 'gloss', 110],
    ['unlabelled.png', null, null, 120],
    ['nested/supplier_2.png', 'front', 'matte', 130],
  ] as const;
  try {
    await mkdir(join(assets, 'nested'), { recursive: true });
    for (const [path, , , value] of frames) {
      const data = new Uint8Array(96 * 96 * 4).fill(255);
      for (let y = 20; y < 76; y++) for (let x = 24; x < 72; x++) data.set([value, value, value, 255], (y * 96 + x) * 4);
      await writeFile(join(assets, path), encodeRgba8Png({ width: 96, height: 96, data }));
    }
    const labels = frames.flatMap(([path, view, finish]) => view ? [{ path, view, finish }] : []);
    const replaced = 'front-a.png';
    if (bound) {
      const approvals = await Promise.all(labels.map(async label => ({
        ...label, sourceSha256: createHash('sha256').update(await readFile(join(assets, label.path))).digest('hex'),
      })));
      await writeFile(join(assets, replaced), await readFile(join(assets, 'rear.png')));
      await writeFile(mapping, JSON.stringify({ schema: 'catalogue-comparable-views-v1', labels: approvals }));
    } else await writeFile(mapping, JSON.stringify(labels));
    await writeFile(listings, JSON.stringify({ listings: [
      { id: 'SKU-100', title: 'Product A', images: frames.slice(0, -1).map(([path]) => ({ path })) },
      { id: 'SKU-200', title: 'Product B', images: [{ path: frames[6][0] }] },
    ] }));
    const presentation = JSON.parse(await readFile('scripts/catalogue/fixtures/shop-presentation.json', 'utf8'));
    await writeFile(spec, JSON.stringify({ ...presentation, mark: null, stages: { separation: 'editor', tone: 'match' } }));
    const prepared = await promisify(execFile)(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/cli.ts',
      '--listings', listings, '--assets', assets, '--spec', spec, '--out', out, '--local-only', '--on-error', 'report-and-continue',
      '--comparable-views', mapping], { timeout: 150_000 });
    expect(prepared.stdout).toContain(`"eligiblePairs":${bound ? 1 : 3}`);
    if (!bound) expect(prepared.stdout).toContain('"eligiblePairs":3,"subjectCorrections":2');
    const tonePlan = JSON.parse(await readFile(join(out, 'tone-plan.json'), 'utf8'));
    expect(tonePlan.eligibleComparablePairs).toBe(bound ? 1 : 3);
    expect(tonePlan.comparableViews['unlabelled.png']).toBeNull();
    expect(tonePlan.comparableViews[replaced]).toBe(bound ? null : 'front/matte');
    expect(Object.values(tonePlan.groups)).toEqual([expect.objectContaining({ referenceCount: bound ? 2 : 3 })]);
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'));
    for (const row of manifest.rows) {
      expect(row.outputs.length).toBeGreaterThan(0);
      if (!bound) {
        expect(tonePlan.adjustments[row.imageId].identity).toBe(row.sourceImage !== 'front-a.png' && row.sourceImage !== 'front-b.png');
      } else if (row.sourceImage === replaced) {
        expect(row.comparableViewApproval).toMatchObject({ status: 'source-mismatch' });
        expect(tonePlan.adjustments[row.imageId]).toMatchObject({ identity: true, exposureEv: 0, wbGains: [1, 1, 1] });
      } else if (row.sourceImage !== 'unlabelled.png') {
        expect(row.comparableViewApproval).toMatchObject({ status: 'verified' });
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);

it('reports product sets, fixes offline, preserves originals and produces identical image and manifest bytes across reruns', async () => {
  const { root, input } = await fixture([250, 244, 240]), report = join(root, 'report');
  const original = await readFile(join(input, 'product-a/1.png'));
  expect(await reportCatalogue(input, report, policy)).toMatchObject({ images: 3, sets: 2, errors: 0 });
  const reportPath = join(report, 'report.json');
  const data = JSON.parse(await readFile(reportPath, 'utf8')) as { rows: { flags: unknown[] }[]; coverage: string[]; backdropTarget: { referenceCount: number } };
  expect(data.backdropTarget.referenceCount).toBe(3);
  expect(data.rows.every(r => r.flags.length > 0)).toBe(true);
  expect(data.coverage.join(' ')).toContain('marketplace:batch');
  const first = join(root, 'first'), second = join(root, 'second');
  expect(await fixCatalogue(reportPath, first)).toMatchObject({ fixed: 3, withheld: 0 });
  await fixCatalogue(reportPath, second);
  const manifest = JSON.parse(await readFile(join(first, 'manifest.json'), 'utf8')) as { rows: { afterFlags: { metric: string }[] }[] };
  expect(manifest.rows.every(row => !row.afterFlags.some(flag => flag.metric === 'white-balance-against-set'))).toBe(true);
  expect(await readFile(join(first, 'manifest.json'))).toEqual(await readFile(join(second, 'manifest.json')));
  for (const file of await readdir(join(first, 'images'))) expect(await readFile(join(first, 'images', file))).toEqual(await readFile(join(second, 'images', file)));
  expect(await readFile(join(input, 'product-a/1.png'))).toEqual(original);
  expect(await readFile(join(first, 'contact-sheet.html'), 'utf8')).toContain('Before');
  const performance = JSON.parse(await readFile(join(first, 'performance.json'), 'utf8')) as { images: { peakRssMiB: number; wallMs: number }[] };
  expect(performance.images.every(r => r.peakRssMiB > 0 && r.wallMs > 0)).toBe(true);
  await expect(fixCatalogue(reportPath, first)).rejects.toThrow(/EEXIST/u);
}, 120000);
it('fails closed before output on stale source hashes, escaping symlinks and nested output', async () => {
  const { root, input } = await fixture(), report = join(root, 'report');
  await reportCatalogue(input, report, policy);
  const invalid = JSON.parse(await readFile(join(report, 'report.json'), 'utf8'));
  invalid.sets['folder:product-a'].whiteBalance = [null, 0];
  await writeFile(join(root, 'invalid.json'), JSON.stringify(invalid));
  await expect(fixCatalogue(join(root, 'invalid.json'), join(root, 'invalid-out'))).rejects.toThrow('Invalid white balance target');
  expect(await readdir(root)).not.toContain('invalid-out');
  await writeFile(join(input, 'product-a/1.png'), 'changed');
  await expect(fixCatalogue(join(report, 'report.json'), join(root, 'stale'))).rejects.toThrow('Source changed');
  const stale = await consistencyCli(['--report', join(report, 'report.json'), '--out', join(root, 'stale'),
    '--on-error', 'report-and-continue'], 1);
  expect(stale.stdout).toBe('');
  expect(stale.stderr).toContain('Source changed');
  expect(await readdir(root)).not.toContain('stale');
  await expect(reportCatalogue(input, join(input, 'nested'), policy)).rejects.toThrow('Output must be separate');
  await symlink(join(root, 'report'), join(input, 'escape'));
  await expect(reportCatalogue(input, join(root, 'escape-out'), policy)).rejects.toThrow('symlinks are refused');
}, 120000);
it('continues past corrupt images and reports withheld rather than inventing a successful fix', async () => {
  const { root, input } = await fixture();
  const report = join(root, 'report'), fix = join(root, 'fix'), views = join(root, 'views.json');
  try {
    await writeFile(join(input, 'product-b/bad.png'), 'invalid');
    await writeFile(join(input, 'empty.png'), encodeRgba8Png({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) }));
    await writeFile(views, JSON.stringify({ schema: 'catalogue-comparable-views-v1', labels: [
      { path: 'product-b/bad.png', view: 'front', finish: 'matte' },
    ] }));
    const reportArgs = ['--input', input, '--out', report, '--width', '80', '--height', '100', '--comparable-views', views];
    const fixArgs = ['--report', join(report, 'report.json'), '--out', fix];
    const measured = await consistencyCli(reportArgs, 2);
    const corrected = await consistencyCli(fixArgs, 2);
    expect(JSON.parse(measured.stdout)).toMatchObject({ images: 5, errors: 1, unverifiedViews: 0 });
    const measurements = JSON.parse(await readFile(join(report, 'report.json'), 'utf8'));
    expect(measurements.rows).toContainEqual(expect.objectContaining({ path: 'product-b/bad.png', error: expect.any(String),
      comparableViewApproval: expect.objectContaining({ status: 'missing-digest' }) }));
    expect(JSON.parse(corrected.stdout)).toMatchObject({ fixed: 3, skipped: 2, withheld: 2, needsReview: 0, toneKept: 3 });
    expect(JSON.parse(await readFile(join(fix, 'triage.json'), 'utf8')).counts).toMatchObject({ failed: 1, abstained: 1, review: 0 });
    for (const [args, stdout] of [[reportArgs, measured.stdout], [fixArgs, corrected.stdout]] as const) {
      expect((await consistencyCli([...args, '--resume', '--on-error', 'report-and-continue'])).stdout).toBe(stdout);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120000);

it('writes graded partial candidates for uncertain products and lifestyle sets, with explicit skip reasons', async () => {
  const { root, input } = await fixture();
  await mkdir(join(input, 'lifestyle'));
  for (const n of [1, 2]) {
    const data = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) data.set(i % 2 ? [50, 110, 150, 255] : [130, 70, 45, 255], i * 4);
    await writeFile(join(input, 'lifestyle', n + '.png'), encodeRgba8Png({ width: 64, height: 64, data }));
  }
  const shadow = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i++) shadow.set([242, 240, 238, 255], i * 4);
  for (let y = 15; y < 45; y++) for (let x = 15; x < 45; x++) shadow.set([80, 40, 60, 255], (y * 64 + x) * 4);
  for (let y = 45; y < 49; y++) for (let x = 15; x < 45; x++) shadow.set([220, 218, 216, 255], (y * 64 + x) * 4);
  await writeFile(join(input, 'product-a', 'shadow.png'), encodeRgba8Png({ width: 64, height: 64, data: shadow }));
  const colouredBackdrop = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i++) colouredBackdrop.set([135, 175, 205, 255], i * 4);
  for (let y = 15; y < 45; y++) for (let x = 15; x < 45; x++) colouredBackdrop.set([80, 40, 60, 255], (y * 64 + x) * 4);
  for (let y = 15; y < 45; y++) colouredBackdrop.set([220, 200, 40, 255], (y * 64 + 15) * 4);
  await writeFile(join(input, 'product-a', 'coloured.png'), encodeRgba8Png({ width: 64, height: 64, data: colouredBackdrop }));
  await writeFile(join(input, 'product-a', 'empty.png'), encodeRgba8Png({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) }));
  await reportCatalogue(input, join(root, 'report'), policy);
  const first = join(root, 'first'), second = join(root, 'second');
  expect(await fixCatalogue(join(root, 'report/report.json'), first)).toMatchObject({ fixed: 7, skipped: 1, backgroundConsistent: 4 });
  await fixCatalogue(join(root, 'report/report.json'), second);
  const bytes = await readFile(join(first, 'manifest.json'));
  expect(bytes).toEqual(await readFile(join(second, 'manifest.json')));
  const manifest = JSON.parse(bytes.toString()) as { rows: { path: string; status: string; withheld: string[]; afterFlags: { metric: string }[] | null; confidence: Record<string, { applied: boolean; confidence: string }>; operations: { mode: string } }[] };
  const lifestyle = manifest.rows.filter(row => row.path.startsWith('lifestyle/'));
  expect(lifestyle).toHaveLength(2);
  for (const row of lifestyle) {
    expect(row.status).toBe('corrected-partly');
    expect(row.operations.mode).toBe('tone-and-size-only');
    expect(row.confidence.exposure).toMatchObject({ applied: false, confidence: 'unavailable' });
    expect(row.withheld).toContain('tone kept: no comparable photos');
    expect(row.confidence.background.applied).toBe(false);
  }
  const shadowRow = manifest.rows.find(row => row.path.endsWith('shadow.png'))!;
  expect(shadowRow.status).toBe('corrected-partly');
  expect(shadowRow.confidence.whiteBalance.applied).toBe(false);
  expect(shadowRow.operations.mode).toBe('plain-background');
  expect(shadowRow.confidence.background).toMatchObject({ applied: true, confidence: 'medium' });
  expect(shadowRow.afterFlags?.some(flag => flag.metric === 'background-colour' || flag.metric === 'background-evenness')).toBe(false);
  const colouredRow = manifest.rows.find(row => row.path.endsWith('coloured.png'))!;
  expect(colouredRow.status).toBe('corrected-partly');
  expect(colouredRow.confidence.background.applied).toBe(false);
  expect(manifest.rows.find(row => row.path.endsWith('empty.png'))).toMatchObject({ status: 'skipped', withheld: expect.arrayContaining(['No visible pixels in source alpha']) });
  for (const file of await readdir(join(first, 'images'))) expect(await readFile(join(first, 'images', file))).toEqual(await readFile(join(second, 'images', file)));
  const sheetHtml = await readFile(join(first, 'contact-sheet.html'), 'utf8');
  expect(sheetHtml).toContain('tone-and-size-only');
  expect(sheetHtml).toContain('plain-background');
}, 120000);
