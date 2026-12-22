import { MARK_FRAME_REASON } from './consistencyMarks';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import jpeg from 'jpeg-js';
import { chromium } from '@playwright/test';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { writeSyntheticDng } from '@/lib/image/rawDng.testFixture';
import { TONE_KEPT_FOLDER_UNVERIFIED } from '@/lib/marketplace/toneMatch';
import { decodeSource, decodeSourceSrgb } from '../marketplaceBatch/decode';
import { batchDigest } from './batchJournal';
import { PersistentPhotoWorker } from './batchSupervisor';
import * as consistency from './consistency';
import { skipWithoutPillowColour } from './pillow.testFixture';
import * as toneMatch from './toneMatch';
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
const policy = { width: 80, height: 100, margin: 0.1 };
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
}, 60_000);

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
}, 60_000);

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
}, 60_000);

function syntheticCmykJpeg(): Buffer {
  // This 16 × 8 white/cyan test image has EXIF orientation 6 and a synthetic
  // CMYK-to-Lab LUT that deliberately maps cyan to orange.
  return Buffer.from([
    '/9j/7gAOQWRvYmUAZAAAAAAA/+EAIkV4aWYAAE1NACoAAAAIAAEBEgADAAAAAQAGAAAAAAAA/+IBUElDQ19QUk9GSUxFAAEBAAAB',
    'QAAAAAACEAAAcHJ0ckNNWUtMYWIgB+oAAQABAAAAAAAAYWNzcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbWAAEAAAAA',
    '0y0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQTJCMAAAAJAAAACwbWZ0MgAAAAAE',
    'AwIAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAIAAgAA//8AAP//AAD//wAA////AIAAgADMOIAAgAD/AIAA',
    'cGDMOIAAcGD/AGx4gADMOGx4gAD/AGx4cGDMOGx4cGChQKE0nUxueKE0nUyhQKE0jaxueKE0jayhQI2snUxueI2snUyhQI2sjaxu',
    'eI2sjawAAP//AAD//wAA////2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB',
    'AQEBAQEBAQEBAQH/wAAUCAAIABAEQxEATREAWREASxEA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgED',
    'AwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdI',
    'SUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW',
    '19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADgRDAE0AWQBLAAA/AP7+K/v4r+/iv7+K/wAAeiiiv//Z',
  ].join(''), 'base64');
}

it('measures profiled CMYK without starting a browser and applies the ICC and EXIF data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-cmyk-'));
  const launch = vi.mocked(chromium.launch);
  const defaultLaunch = launch.getMockImplementation()!;
  launch.mockRejectedValue(new Error('Browser launch forbidden'));
  try {
    const bytes = syntheticCmykJpeg();
    const source = join(root, 'photo.jpg');
    await writeFile(source, bytes);
    const decoded = await decodeSourceSrgb(bytes);
    expect(decoded).toMatchObject({ ok: true, source: { width: 8, height: 16, orientation: 6, alphaInput: false, colorProfile: expect.any(String) } });
    if (!decoded.ok) throw new Error(decoded.reason);
    const { rgba, width } = decoded.source;
    expect([...rgba.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
    const orange = (12 * width + 4) * 4;
    const [red, green, blue, alpha] = rgba.subarray(orange, orange + 4);
    // The cyan node of the synthetic LUT is Lab(63.2, 33.2, 29.3): analytically sRGB (217, 128, 103). The colour
    // WASM (moxcms) lands on it; LittleCMS's perceptual v2 handling gave about (210, 88, 6).
    expect(red).toBeGreaterThan(190);
    expect(green).toBeGreaterThan(60);
    expect(green).toBeLessThan(140);
    expect(blue).toBeLessThan(115);
    expect(red! - blue!).toBeGreaterThan(90);
    expect(alpha).toBe(255);
    const { result } = await worker({ source, out: root, id: '000001', policy });
    expect(result.measurement).toMatchObject({ width: 8, height: 16 });
    expect(result.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(await readFile(source)).toEqual(bytes);
    expect(chromium.launch).not.toHaveBeenCalled();
  } finally {
    launch.mockImplementation(defaultLaunch);
    await rm(root, { recursive: true, force: true });
  }
});

it('refuses CMYK without an ICC profile', async () => {
  const tagged = syntheticCmykJpeg();
  const marker = tagged.indexOf(Buffer.from([0xff, 0xe2]));
  const bytes = Buffer.concat([tagged.subarray(0, marker), tagged.subarray(marker + 2 + tagged.readUInt16BE(marker + 2))]);
  const direct = decodeSource(bytes);
  expect(direct).toMatchObject({ ok: false, reason: expect.stringMatching(/^cmyk-unsupported:/) });
  await expect(decodeSourceSrgb(bytes)).resolves.toEqual(direct);
  expect(chromium.launch).not.toHaveBeenCalled();
});

it('rejects a truncated profiled CMYK scan without falling back to Chromium', async context => {
  skipWithoutPillowColour(context);
  const bytes = syntheticCmykJpeg();
  await expect(decodeSourceSrgb(bytes.subarray(0, bytes.length - 20))).resolves.toEqual({
    ok: false, reason: 'decode-failed: CMYK JPEG or ICC conversion failed',
  });
  expect(chromium.launch).not.toHaveBeenCalled();
});

it('measures a WebP through the local colour decoder and closes Chromium', async () => {
  const image = photo(85);
  const bytes = Buffer.from('RIFF0000WEBPpayload');
  const root = await mkdtemp(join(tmpdir(), 'consistency-webp-'));
  const fetchOriginal = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, options?: RequestInit) => fetchOriginal(new URL(url, browser.origin), options));
  vi.stubGlobal('createImageBitmap', async () => ({ ...size, close: vi.fn() }));
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage: vi.fn(), getImageData: () => ({ data: image.data }) }; }
  });
  try {
    const source = join(root, 'photo.webp');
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
    const bytes = jpeg.encode(photo([85, 111, 129]), 100).data;
    await writeFile(source, bytes);
    const decoded = await decodeSourceSrgb(bytes);
    if (!decoded.ok) throw new Error(decoded.reason);
    const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
    expect(digest(bytes)).toBe('aa5d9972fb5fdbd1894895d3248190e57f9b0dc454e418a6232481a3072214a5');
    // The mozjpeg WASM decode (jpegWasmDecode.ts); GIMPSHOP_JPEG_DECODER=js still gives the jpeg-js pins 3a2081cf… / 1f6f958c….
    expect(digest(decoded.source.rgba)).toBe('bb854b122cfe8e297a1c6de6122c83eeb4685cf50c40e4aaa6c6536c78a3fea5');
    const { result } = await worker({ source, out: root, id: '000001', policy, target: consistency.setTarget([]) });
    expect(result.measurement).toMatchObject(size);
    expect(result.outputSha256).toBe('5bdd99a46fa7f2c2508a842d9fd8f25e798095dba32e687cdb4fe32e978eef5a');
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
    await expect(reportCatalogue(input, join(root, 'report'), inCapPolicy)).resolves.toMatchObject({ sets: 3, errors: 0, unverifiedFolders: 1 });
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
    await reportCatalogue(input, approvedRoot, inCapPolicy, 'product-groups', false, false, labels);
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
    await reportCatalogue(input, report, inCapPolicy);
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
    MARK_FRAME_REASON,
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

it('ignores macOS dotfiles, AppleDouble sidecars, and hidden directories in reportCatalogue', async () => {
  const root = await mkdtemp(join(tmpdir(), 'consistency-dotfiles-'));
  const input = join(root, 'input'), out = join(root, 'report');
  const request = vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(work => worker(work as Parameters<typeof worker>[0]));
  try {
    await mkdir(input);
    await writeFile(join(input, 'a.png'), encodeRgba8Png(photo(90)));
    await writeFile(join(input, '.DS_Store'), 'junk');
    await writeFile(join(input, '._a.jpg'), 'appledouble-not-a-jpeg');
    await mkdir(join(input, '.hidden'));
    await writeFile(join(input, '.hidden', 'b.jpg'), 'hidden-jpg');
    const summary = await reportCatalogue(input, out, policy);
    expect(summary).toMatchObject({ images: 1 });
    expect(request).toHaveBeenCalledTimes(1);
    const report = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'));
    expect(report.rows.map((item: { path: string }) => item.path)).toEqual(['a.png']);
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
}, 60_000);
