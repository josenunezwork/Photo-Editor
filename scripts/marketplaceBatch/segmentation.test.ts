// Polarity and candidate choice in the marketplace segmentation stage, with fake SAM ports.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { maskSanity } from '@/lib/marketplace';
import { parseSam31Request, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31InteractivePrompts, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';

import { complementMask, segmentSource, WHITE_FAST_PATH_BORDER_FRACTION, whiteBorderFraction, type SegmentInput, type SegmenterPorts } from './segmentation';

const W = 64;
const H = 48;

/** A red product (x 20..43, y 10..29) on a green, slightly textured backdrop. */
function scene(): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inside = x >= 20 && x < 44 && y >= 10 && y < 30;
    rgba.set(inside ? [200, 30, 30, 255] : [90, 140 + ((x + y) % 3), 60, 255], (y * W + x) * 4);
  }
  return rgba;
}

function rect(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(W * H);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[y * W + x] = 255;
  return mask;
}

const PRODUCT = rect(20, 10, 44, 30);
/** What a box prompt sometimes returns on these photos: the backdrop, with the product cut out. */
const BACKDROP = complementMask(PRODUCT);
/** Top half of the frame: it and its complement both touch half the border, so neither is sane. */
const TOP_HALF = rect(0, 0, W, 24);

const b64 = (mask: Uint8Array) => Buffer.from(mask).toString('base64');

function sam31Response(request: Sam31Request, masks: readonly (readonly [Uint8Array, number])[]): Sam31Response {
  const scoreKind = request.mode === 'text' ? 'detector-confidence' as const : 'predicted-iou' as const;
  return { version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256, width: W, height: H, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: request.mode, masks: masks.map(([mask, score]) => ({ alpha8Base64: b64(mask), score, scoreKind })), detectedCount: masks.length, hasMore: false, elapsedMs: { encode: 0, decode: 0 } };
}

/** A SAM 3.1 port whose text queries find nothing, so every image reaches the box and point fallback. */
function interactiveOnly(answer: (prompts: Sam31InteractivePrompts) => readonly (readonly [Uint8Array, number])[]): NonNullable<SegmenterPorts['sam31']> {
  return { segment: async (request: Sam31Request) => {
    expect(parseSam31Request(request)).not.toBeNull();
    return sam31Response(request, request.mode === 'text' ? [] : answer(request.prompts));
  } };
}

let cacheDir = '';
beforeEach(async () => { cacheDir = await mkdtemp(join(tmpdir(), 'mkt-seg-')); });
afterEach(async () => { await rm(cacheDir, { recursive: true, force: true }); });

function input(ports: SegmenterPorts, overrides: Partial<SegmentInput> = {}): SegmentInput {
  return { source: { width: W, height: H, rgba: scene() }, alphaMask: null, stem: 's', sourceDigest: 'b'.repeat(64), maskDir: null, cacheDir, sam: 'sam31', textPrompt: 'product', ports, samLock: <T>(work: () => Promise<T>) => work(), skipWhite: true, ...overrides };
}

function same(a: Uint8Array | null, b: Uint8Array): boolean {
  return a !== null && a.length === b.length && a.every((value, index) => (value >= 128) === (b[index]! >= 128));
}

describe('mask polarity test', () => {
  it('rejects the backdrop, the whole frame and specks, and accepts the product', () => {
    const size = { width: W, height: H };
    expect(maskSanity(PRODUCT, size)).toMatchObject({ sane: true, borderContact: 0 });
    expect(maskSanity(BACKDROP, size)).toMatchObject({ sane: false, borderContact: 1 });
    expect(maskSanity(rect(0, 0, W, H), size).sane).toBe(false);
    expect(maskSanity(rect(30, 20, 31, 21), size).reason).toMatch(/covers/);
    expect(maskSanity(TOP_HALF, size).reason).toMatch(/touches/);
  });
});

describe('marketplace segmentation candidate choice', () => {
  it('retains the entire source when a nonuniform pale backdrop has no qualified local matte', async () => {
    const rgba = scene();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const pale = 200 + Math.round(55 * x / (W - 1));
      rgba.set([pale, pale, pale, 255], (y * W + x) * 4);
      if (x >= 26 && x < 38 && y >= 18 && y < 28) rgba.set([170, 30, 30, 255], (y * W + x) * 4);
    }
    const result = await segmentSource(input({}, { source: { width: W, height: H, rgba }, sam: 'none', skipWhite: false }));
    expect(result).toMatchObject({ route: 'source-retained', status: 'uncertain', reason: expect.stringContaining('source retained without cropping') });
    expect(result.mask?.every(value => value === 255)).toBe(true);
    expect(result.local?.foreground).toEqual(rgba);
  });
  it('preserves generated model interiors and binds the hole policy to cached masks', async () => {
    const ring = PRODUCT.slice();
    for (let y = 15; y < 25; y++) for (let x = 25; x < 35; x++) ring[y * W + x] = 0;
    let calls = 0;
    const sam31 = { segment: async (request: Sam31Request) => { calls++; return sam31Response(request, [[ring, 0.9]]); } };
    const opened = await segmentSource(input({ sam31 }));
    expect(opened.mask![20 * W + 30]).toBe(0);
    const preserved = await segmentSource(input({ sam31 }, { holePolicy: 'preserve' }));
    expect(calls).toBe(2);
    expect(preserved.mask![20 * W + 30]).toBe(255);
    expect(preserved.reason).toContain('preserved-model-interiors');
    const cached = await segmentSource(input({ sam31 }, { holePolicy: 'preserve' }));
    expect(cached.route).toBe('mask-cache');
    expect(cached.mask![20 * W + 30]).toBe(255);
    expect(calls).toBe(2);
  });
  it('keeps the local uncertain candidate when configured inference fails', async () => {
    const source = { width: W, height: H, rgba: scene() };
    for (let y = 15; y < 25; y++) for (let x = 25; x < 35; x++) source.rgba.set([90, 140, 60, 255], (y * W + x) * 4);
    const result = await segmentSource(input({ sam31: { segment: async () => { throw new Error('sam31-timeout'); } } }, { source, skipWhite: false }));
    expect(result.route).toBe('plain-background');
    expect(result.mask).not.toBeNull();
    expect(result.status).toBe('uncertain');
    expect(result.reason).toContain('qualified-local-model-failed');
  });

  it('uses a plain local matte without calling a configured model', async () => {
    const result = await segmentSource(input({ sam31: { segment: async () => { throw new Error('must not be called'); } } }, { skipWhite: false }));
    expect(result.route).toBe('plain-background');
    expect(result.reason).toBeNull();
  });
  it('takes the complement when SAM 3.1 returns the backdrop for a box prompt', async () => {
    const result = await segmentSource(input({ sam31: interactiveOnly(() => [[BACKDROP, 0.97]]) }));
    expect([result.route, result.status, result.candidate]).toEqual(['sam31-box', 'ok', 'sam31-box#0-complement']);
    expect(same(result.mask, PRODUCT)).toBe(true);
  });

  it('chooses among the multimask outputs by the scored rule, not by confidence alone', async () => {
    const result = await segmentSource(input({ sam31: interactiveOnly(() => [[BACKDROP, 0.97], [PRODUCT, 0.61]]) }));
    expect(result.candidate).toBe('sam31-box#1');
    expect(same(result.mask, PRODUCT)).toBe(true);
  });

  it('retries SAM 3.1 with a point at the saliency centroid inside the saliency box when no box mask is sane', async () => {
    const prompts: Sam31InteractivePrompts[] = [];
    const sam31 = interactiveOnly(request => { prompts.push(request); return prompts.length === 1 ? [[TOP_HALF, 0.9]] : [[PRODUCT, 0.8]]; });
    const result = await segmentSource(input({ sam31 }));
    expect(prompts).toHaveLength(2);
    expect(prompts[1]!.foreground).toEqual([[(32 + 0.5) / W, (20 + 0.5) / H]]);
    expect(prompts[1]!.box).toEqual([[20 / W, 10 / H], [44 / W, 30 / H]]);
    expect([result.status, result.candidate]).toEqual(['ok', 'sam31-point#0']);
  });

  it('marks the segmentation uncertain, with a reason, when no candidate passes', async () => {
    const result = await segmentSource(input({ sam31: interactiveOnly(() => [[TOP_HALF, 0.9]]) }));
    expect(result.status).toBe('uncertain');
    expect(result.reason).toMatch(/no mask candidate passed the polarity test \(4 tried\).*touches/);
    expect(result.mask).not.toBeNull();
  });

  it('tries the caller prompt, the per-image nouns, then the fixed nouns, and accepts only a sane SAM 3.1 mask', async () => {
    const texts: string[] = [];
    const sam31 = { segment: async (request: Sam31Request) => {
      expect(parseSam31Request(request)).not.toBeNull();
      if (request.mode !== 'text') throw new Error('The box fallback must not run when a text mask is sane.');
      texts.push(request.text);
      return sam31Response(request, request.text === 'teapot' ? [[PRODUCT, 0.7]] : [[BACKDROP, 0.9]]);
    } };
    const result = await segmentSource(input({ sam31 }, { sam: 'sam31', extraPrompts: ['kettle', 'teapot'] }));
    expect(texts).toEqual(['product', 'kettle', 'teapot']);
    expect([result.route, result.status, result.candidate]).toEqual(['sam31-text', 'ok', 'sam31-text "teapot"#0']);
  });

  it('reuses a cached mask only for the same SAM mode and prompt list', async () => {
    let calls = 0;
    const sam31 = { segment: async (request: Sam31Request) => { calls += 1; return sam31Response(request, [[PRODUCT, 0.8]]); } };
    await segmentSource(input({ sam31 }, { sam: 'sam31' }));
    expect(calls).toBe(1);
    expect((await segmentSource(input({ sam31 }, { sam: 'sam31' }))).route).toBe('mask-cache');
    expect(calls).toBe(1);
    const other = await segmentSource(input({ sam31 }, { sam: 'sam31', textPrompt: 'bottle' }));
    expect(other.route).toBe('sam31-text');
    expect(other.notes.join(' ')).toMatch(/mask cache ignored/);
    expect(calls).toBe(2);
    // SAM off never reads the cache.
    expect((await segmentSource(input({ sam31 }, { sam: 'none' }))).route).toBe('source-retained');
  });

  it('does not reuse a mask cached from the removed SAM 2.1 box route', async () => {
    let calls = 0;
    const sam31 = { segment: async (request: Sam31Request) => { calls += 1; return sam31Response(request, [[PRODUCT, 0.8]]); } };
    expect((await segmentSource(input({ sam31 }))).route).toBe('sam31-text');
    expect((await segmentSource(input({ sam31 }))).route).toBe('mask-cache');
    const sidecarPath = join(cacheDir, 'b'.repeat(64) + '.json');
    const sidecar = JSON.parse(await readFile(sidecarPath, 'utf8')) as Record<string, unknown>;
    await writeFile(sidecarPath, JSON.stringify({ ...sidecar, route: 'sam2-box', candidate: 'sam2-box#0' }) + '\n');
    expect((await segmentSource(input({ sam31 }))).route).toBe('sam31-text');
    expect(calls).toBe(2);
  });
});

describe('white fast path', () => {
  it('matches the cutout child: a product standing on the frame edge still takes the fast path', async () => {
    const width = 100; const height = 80;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    // A dark product touching the bottom edge over 30 % of its width: 15 % of the 2 px ring.
    for (let y = 30; y < height; y++) for (let x = 35; x < 65; x++) rgba.set([40, 30, 20, 255], (y * width + x) * 4);
    const fraction = whiteBorderFraction({ width, height, rgba });
    expect(fraction).toBeCloseTo(1 - 60 / 704, 6);
    expect(fraction).toBeGreaterThanOrEqual(WHITE_FAST_PATH_BORDER_FRACTION);
    expect(fraction).toBeLessThan(0.97);
    const result = await segmentSource({ ...input({}), skipWhite: false, source: { width, height, rgba } });
    expect(result.route).toBe('plain-background');
    // Not white: the median border colour is more than ΔE2000 10 from white.
    expect(whiteBorderFraction({ width: W, height: H, rgba: scene() })).toBe(0);
  });
});
