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
    for (const adjustment of plan.adjustments.values()) { adjustment.abstainReason = null; adjustment.conflictFlags = []; }
    return plan;
  });
  const reasons = ['vendor mark touches product: kept in frame for review',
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
