import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import jpeg from 'jpeg-js';
import { chromium } from '@playwright/test';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { TONE_KEPT_FOLDER_UNVERIFIED } from '@/lib/marketplace/toneMatch';
import { decodeSource } from '../marketplaceBatch/decode';
import { PersistentPhotoWorker } from './batchSupervisor';
import * as consistency from './consistency';
import * as toneMatch from './toneMatch';
import { fixCatalogue, reportCatalogue, worker } from './consistencyIO';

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
const policy = { width: 80, height: 100, margin: 0.1 };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function photo(subject: number, backdrop = 255) {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const v = x >= 12 && x < 40 && y >= 15 && y < 45 ? subject : backdrop;
      data.set([v, v, v, 255], (y * size.width + x) * 4);
    }
  }
  return { ...size, data };
}

function cmykWithProfile(rgb: Uint8Array): Uint8Array {
  const raw = Buffer.from(rgb);
  const icc = Buffer.alloc(132);
  icc.writeUInt32BE(132, 0);
  icc[8] = 2;
  icc.write('mntr', 12);
  icc.write('CMYK', 16);
  icc.write('Lab ', 20);
  icc.write('acsp', 36);
  const payload = Buffer.concat([Buffer.from('ICC_PROFILE\0\x01\x01', 'binary'), icc]);
  const segment = Buffer.alloc(4 + payload.length);
  segment[0] = 0xff;
  segment[1] = 0xe2;
  segment.writeUInt16BE(2 + payload.length, 2);
  payload.copy(segment, 4);
  const sof = raw.findIndex((value, i) => value === 0xff && raw[i + 1] === 0xc0);
  raw[sof + 9] = 4;
  return Buffer.concat([raw.subarray(0, 2), segment, raw.subarray(2)]);
}

it('measures a CMYK JPEG through the local colour decoder and closes Chromium', async () => {
  const image = photo(85);
  const bytes = cmykWithProfile(jpeg.encode(image, 100).data);
  expect(decodeSource(bytes)).toMatchObject({ ok: false, reason: expect.stringMatching(/^cmyk-icc-requires-browser:/) });
  const root = await mkdtemp(join(tmpdir(), 'consistency-cmyk-'));
  const fetchOriginal = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, options?: RequestInit) => fetchOriginal(new URL(url, browser.origin), options));
  vi.stubGlobal('createImageBitmap', async () => ({ ...size, close: vi.fn() }));
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage: vi.fn(), getImageData: () => ({ data: image.data }) }; }
  });
  try {
    const source = join(root, 'photo.jpg');
    await writeFile(source, bytes);
    const { result } = await worker({ source, out: root, id: '000001', policy });
    expect(result.measurement).toMatchObject({ ...size, clippedBackdrop: true, exposureBasis: 'subject' });
    expect(chromium.launch).toHaveBeenCalledOnce();
    expect(browser.close).toHaveBeenCalledOnce();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('measures RGB JPEGs and verifies the encoded PNG without launching Chromium', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-rgb-'));
  try {
    const source = join(root, 'photo.jpg');
    await writeFile(source, jpeg.encode(photo(85), 100).data);
    const { result } = await worker({ source, out: root, id: '000001', policy, target: consistency.setTarget([]) });
    expect(result.measurement).toMatchObject(size);
    expect(result.outputSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.after).toMatchObject({ width: policy.width, height: policy.height });
    expect(chromium.launch).not.toHaveBeenCalled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('uses the folder evidence rule in report, fix, and stale-approval target recomputation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-folder-'));
  const input = join(root, 'input');
  const reportPath = join(root, 'report', 'report.json');
  const fixRoot = join(root, 'fix');
  vi.spyOn(PersistentPhotoWorker.prototype, 'request')
    .mockImplementation(work => worker(work as Parameters<typeof worker>[0]));
  const setTarget = vi.spyOn(consistency, 'setTarget');
  try {
    await mkdir(join(input, 'white'), { recursive: true });
    await mkdir(join(input, 'studio'));
    for (const [path, subject, backdrop] of [
      ['white/a.png', 85, 255], ['white/b.png', 166, 255],
      ['studio/a.png', 85, 228], ['studio/b.png', 166, 202],
      ['ABC123_1.png', 85, 255], ['ABC123_2.png', 166, 255],
    ] as const) {
      await writeFile(join(input, path), encodeRgba8Png(photo(subject, backdrop)));
    }
    const textured = photo(125);
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
      const tone = (x + y) % 2 === 0 ? 60 : 170;
      textured.data.set([tone, tone, tone, 255], (y * size.width + x) * 4);
    }
    await writeFile(join(input, 'white/c.png'), encodeRgba8Png(textured));
    await expect(reportCatalogue(input, join(root, 'report'), policy)).resolves.toMatchObject({ sets: 3, errors: 0, unverifiedFolders: 1 });
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    expect(report.rows).toContainEqual(expect.objectContaining({ path: 'white/c.png', measurement: expect.objectContaining({
      clippedBackdrop: false, neutralReference: false, exposureBasis: 'frame', exposure: expect.any(Number),
    }) }));
    expect(report.sets['folder:white']).toMatchObject({ exposure: null, exposureReason: TONE_KEPT_FOLDER_UNVERIFIED, images: 2, frameImages: 1 });
    for (const id of ['folder:studio', 'sku:abc123']) {
      expect(report.sets[id].exposure).toEqual(expect.any(Number));
      expect(report.sets[id]).not.toHaveProperty('exposureReason');
    }

    const summary = await fixCatalogue(reportPath, fixRoot);
    const fixed = JSON.parse(await readFile(join(fixRoot, 'manifest.json'), 'utf8'));
    expect(fixed.rows.filter((row: { product: string }) => row.product === 'folder:white')).toHaveLength(3);
    expect(fixed.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'white/a.png', operations: expect.objectContaining({ exposureEv: 0 }), withheld: expect.arrayContaining([TONE_KEPT_FOLDER_UNVERIFIED]) }),
      expect.objectContaining({ path: 'studio/a.png', operations: expect.objectContaining({ exposureEv: 0.5 }),
        withheld: expect.arrayContaining(['Exposure match limited to 0.5 EV']) }),
      expect.objectContaining({ path: 'ABC123_1.png', operations: expect.objectContaining({ exposureEv: 0.5 }) }),
    ]));
    const triage = JSON.parse(await readFile(join(fixRoot, 'triage.json'), 'utf8'));
    expect(triage.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ photo: 'white/a.png', status: 'completed' }),
      expect.objectContaining({ photo: 'white/b.png', status: 'completed' }),
      expect.objectContaining({ photo: 'white/c.png', status: 'review' }),
      expect.objectContaining({ photo: 'studio/a.png', status: 'review' }),
    ]));
    expect(summary).toMatchObject({ unverifiedFolders: 1, needsReview: triage.counts.review });

    const invalid = join(root, 'invalid.json');
    await writeFile(invalid, JSON.stringify({ ...report, sets: {
      ...report.sets, 'folder:white': { ...report.sets['folder:white'], exposureReason: 42 },
    } }));
    await expect(fixCatalogue(invalid, join(root, 'invalid-fix'))).rejects.toThrow('Invalid exposure reason');

    const labelledPath = 'white/c.png';
    const labelDigest = createHash('sha256').update(await readFile(join(input, labelledPath))).digest('hex');
    const labels = join(root, 'views.json');
    await writeFile(labels, JSON.stringify({ schema: 'catalogue-comparable-views-v1',
      labels: [{ path: labelledPath, view: 'front', finish: 'matte', sourceSha256: labelDigest }],
    }));
    const approvedRoot = join(root, 'approved');
    await reportCatalogue(input, approvedRoot, policy, 'product-groups', false, false, labels);
    await writeFile(join(input, labelledPath), encodeRgba8Png(photo(130)));
    setTarget.mockClear();
    await fixCatalogue(join(approvedRoot, 'report.json'), join(root, 'stale'));
    expect(setTarget.mock.results.map(result => result.value)).toContainEqual(
      expect.objectContaining({ exposure: null, exposureReason: TONE_KEPT_FOLDER_UNVERIFIED, images: 2 }),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('requires review for layout grades, hero or unknown withholds, and measurable output residuals', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-review-'));
  const input = join(root, 'input'), report = join(root, 'report'), fix = join(root, 'fix');
  const variants = ['retained.png', 'border.png', 'size.png', 'hero.png', 'unknown.png', 'residual.png', 'tone.png'];
  vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(async work => {
    const input = work as Parameters<typeof worker>[0];
    const output = await worker(input);
    const { result } = output;
    if (result.grades && result.after) {
      const caseName = basename(input.source);
      if (caseName === 'retained.png') result.grades.background.applied = false;
      if (caseName === 'border.png') result.grades.framing.applied = false;
      if (caseName === 'size.png') result.grades.size.applied = false;
      if (caseName === 'hero.png') result.withheld.push('Hero baseline clamped');
      if (caseName === 'unknown.png') result.withheld.push('A new correction could not be applied');
      if (caseName === 'residual.png') result.after.width -= 1;
      if (caseName === 'tone.png') result.withheld.push('White balance unchanged: no neutral source or set reference');
    }
    return output;
  });
  try {
    await mkdir(input);
    for (const name of variants) await writeFile(join(input, name), encodeRgba8Png(photo(80)));
    await reportCatalogue(input, report, policy);
    await expect(fixCatalogue(join(report, 'report.json'), fix)).resolves.toMatchObject({
      fixed: variants.length, partial: variants.length, needsReview: 6, toneKept: 1, skipped: 0,
    });
    const triage = JSON.parse(await readFile(join(fix, 'triage.json'), 'utf8'));
    expect(triage.rows).toEqual(expect.arrayContaining(variants.map(photo =>
      expect.objectContaining({ photo, status: photo === 'tone.png' ? 'completed' : 'review' }))));
    const manifest = JSON.parse(await readFile(join(fix, 'manifest.json'), 'utf8'));
    expect(manifest.rows).toContainEqual(expect.objectContaining({ path: 'residual.png', afterFlags: expect.arrayContaining([
      expect.objectContaining({ metric: 'pixel-size' }),
    ]) }));
    expect(triage.rows).toContainEqual(expect.objectContaining({ photo: 'residual.png', reasons: expect.arrayContaining(['pixel-size']) }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('aborts when a hardware correction reports new clipping across the worker boundary', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-clipping-'));
  const input = join(root, 'input'), report = join(root, 'report'), fix = join(root, 'fix');
  const request = vi.spyOn(PersistentPhotoWorker.prototype, 'request')
    .mockImplementation(work => worker(work as Parameters<typeof worker>[0]));
  try {
    await mkdir(input);
    await writeFile(join(input, 'photo.png'), encodeRgba8Png(photo(80)));
    await reportCatalogue(input, report, policy, 'product-groups', true);
    request.mockRejectedValue(new Error('Hardware tone introduced clipping'));
    await expect(fixCatalogue(join(report, 'report.json'), fix)).rejects.toThrow('Hardware tone introduced clipping');
    await expect(readFile(join(fix, 'manifest.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


it('requires mark review before the hardware-tone early return', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-mark-review-'));
  const input = join(root, 'input'), report = join(root, 'report');
  const originalPlan = toneMatch.planAnchorToneMatch;
  vi.spyOn(toneMatch, 'planAnchorToneMatch').mockImplementation((...args) => {
    const plan = originalPlan(...args);
    return { ...plan, adjustments: new Map([...plan.adjustments].map(([id, adjustment]) => [id, { ...adjustment, abstainReason: null, conflictFlags: [] }])) };
  });
  const reasons = ['vendor mark touches product: kept in frame for review',
    'vendor mark framing would clip non-mark content: baseline frame kept for review',
    ...['does-not-fit', 'overlaps-product', 'full-frame-resample'].map(reason => 'vendor mark cannot stay at source scale: ' + reason)];
  const request = vi.spyOn(PersistentPhotoWorker.prototype, 'request')
    .mockImplementation(work => worker(work as Parameters<typeof worker>[0]));
  try {
    await mkdir(input);
    await writeFile(join(input, 'photo.png'), encodeRgba8Png(photo(80)));
    await reportCatalogue(input, report, policy, 'product-groups', true);
    for (const [i, reason] of reasons.entries()) {
      request.mockImplementation(async work => {
        const result = await worker(work as Parameters<typeof worker>[0]);
        result.result.withheld = [reason];
        return result;
      });
      const out = join(root, 'fix-' + i);
      expect.soft((await fixCatalogue(join(report, 'report.json'), out)).needsReview).toBe(1);
      expect.soft(JSON.parse(await readFile(join(out, 'triage.json'), 'utf8')).rows[0].status).toBe('review');
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('learns only from three decoded verified sources and rejects stale learning bytes', async () => {
  const { learnConsistencyMarks } = await import('./consistencyIO');
  const root = await mkdtemp(join(tmpdir(), 'consistency-mark-learning-'));
  try {
    const rows = [];
    for (const [i, bytes] of [encodeRgba8Png(photo(60)), encodeRgba8Png(photo(90)), new Uint8Array([0, 1, 2])].entries()) {
      const path = i + '.png'; await writeFile(join(root, path), bytes);
      rows.push({ path, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    expect(await learnConsistencyMarks(rows, root)).toMatchObject({ markSet: undefined, markLearning: { decoded: 2, identity: null } });
    const third = encodeRgba8Png(photo(120)); await writeFile(join(root, '2.png'), third);
    await expect(learnConsistencyMarks(rows, root)).rejects.toThrow('Source hash changed since report');
    rows[2]!.sha256 = createHash('sha256').update(third).digest('hex');
    const learned = await learnConsistencyMarks(rows, root);
    expect(learned.markSet?.photos).toBe(3);
    expect(learned.markLearning).toMatchObject({ decoded: 3, identity: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(await learnConsistencyMarks(rows, root)).toEqual(learned);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('preserves unmarked PNG bytes with an absent or empty learned cohort', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-mark-parity-'));
  try {
    const source = join(root, 'photo.png'); await writeFile(source, encodeRgba8Png(photo(80)));
    const work = { source, out: root, id: '1', policy, target: consistency.setTarget([]) };
    const baseline = await worker(work);
    const learned = await worker({ ...work, markSet: { templates: [], photos: 3 } });
    expect(learned.result.outputSha256).toBe(baseline.result.outputSha256);
    expect(learned.files).toEqual(baseline.files);
    expect(learned.result.marks).toBeUndefined();
  } finally { await rm(root, { recursive: true, force: true }); }
});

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

it('keeps hardware-tone mark ink native while changing the product tone', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-mark-hardware-'));
  try {
    const image = markedPhoto(), source = join(root, 'photo.png');
    await writeFile(source, encodeRgba8Png(image));
    const anchorAdjustment: toneMatch.AnchorToneAdjustment = { id: '1', regional: true, hardwareAnchors: true,
      exposureEv: -0.25, wbGains: [1, 1, 1], identity: false, expSources: ['hardware'], wbSource: ['hardware'],
      exposureStatus: 'matched', wbStatus: 'matched', abstained: false, abstainReason: null, conflictFlags: [], excludedRegions: [] };
    const work = { source, out: root, id: '1', policy, anchorAdjustment };
    const baseline = await worker(work), output = await worker({ ...work, markSet: { templates: [], photos: 3 } });
    const decodeOutput = (result: Awaited<ReturnType<typeof worker>>) => {
      const decoded = decodeSource(result.files.find(file => file.path === result.result.output)!.bytes);
      if (!decoded.ok) throw new Error(decoded.reason);
      return decoded.source;
    };
    const before = decodeOutput(baseline), after = decodeOutput(output);
    expect(output.result.marks?.[0]?.applied).toBe(true);
    expect(after.width).toBe(600);
    expect(after.rgba[(300 * 600 + 300) * 4]).toBeLessThan(image.data[(300 * 600 + 300) * 4]!);
    let changedWithoutGuard = 0, changedWithGuard = 0;
    for (let y = 550; y < 580; y++) for (let x = 470; x < 580; x++) {
      const p = (y * 600 + x) * 4;
      if (Math.min(...image.data.subarray(p, p + 3)) > 220) continue;
      if (!image.data.subarray(p, p + 4).every((v, c) => v === before.rgba[p + c])) changedWithoutGuard++;
      if (!image.data.subarray(p, p + 4).every((v, c) => v === after.rgba[p + c])) changedWithGuard++;
    }
    expect(changedWithoutGuard).toBeGreaterThan(0);
    expect(changedWithGuard).toBe(0);
    expect(output.result.after?.subject?.centre).toEqual([0.5, 0.5]);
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
      expect(row.withheld).toContain('vendor mark framing would clip non-mark content: baseline frame kept for review');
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
