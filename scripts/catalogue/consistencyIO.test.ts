import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import jpeg from 'jpeg-js';
import { chromium } from '@playwright/test';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { TONE_KEPT_FOLDER_UNVERIFIED } from '@/lib/marketplace/toneMatch';
import { decodeSource, decodeSourceSrgb } from '../marketplaceBatch/decode';
import { PersistentPhotoWorker } from './batchSupervisor';
import * as consistency from './consistency';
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
    expect(red).toBeGreaterThan(190);
    expect(green).toBeGreaterThan(60);
    expect(green).toBeLessThan(110);
    expect(blue).toBeLessThan(25);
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

it('rejects a truncated profiled CMYK scan without falling back to Chromium', async () => {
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
    expect(digest(decoded.source.rgba)).toBe('3a2081cf537c4c591c5303c372888c68bf71c7ee30a37df6e79d7e4152f1ccd0');
    const { result } = await worker({ source, out: root, id: '000001', policy, target: consistency.setTarget([]) });
    expect(result.measurement).toMatchObject(size);
    expect(result.outputSha256).toBe('1f6f958cfbaa6847109622323e4b9b13a21083ad4589ca53c3992067b4e94254');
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
