// Polarity and candidate choice in the marketplace segmentation stage, with fake SAM ports.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { maskSanity } from '@/lib/marketplace';
import { parseSam2Request, SAM2_CHECKPOINT_SHA256, SAM2_MODEL_ID, SAM2_VERSION, type Sam2Request, type Sam2Response } from '@/lib/segmentation/sam2Protocol';
import { parseSam31Request, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';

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

function sam2Response(request: Sam2Request, masks: readonly (readonly [Uint8Array, number])[]): Sam2Response {
  return { version: SAM2_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256, width: W, height: H, modelId: SAM2_MODEL_ID, checkpointSha256: SAM2_CHECKPOINT_SHA256, backend: 'mps', masks: masks.map(([mask, confidence]) => ({ alpha8Base64: b64(mask), confidence })), elapsedMs: { encode: 0, decode: 0 } };
}

function sam31Response(request: Sam31Request, masks: readonly (readonly [Uint8Array, number])[]): Sam31Response {
  return { version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256, width: W, height: H, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: 'text', masks: masks.map(([mask, score]) => ({ alpha8Base64: b64(mask), score, scoreKind: 'detector-confidence' as const })), detectedCount: masks.length, hasMore: false, elapsedMs: { encode: 0, decode: 0 } };
}

let cacheDir = '';
beforeEach(async () => { cacheDir = await mkdtemp(join(tmpdir(), 'mkt-seg-')); });
afterEach(async () => { await rm(cacheDir, { recursive: true, force: true }); });

function input(ports: SegmenterPorts, overrides: Partial<SegmentInput> = {}): SegmentInput {
  return { source: { width: W, height: H, rgba: scene() }, alphaMask: null, stem: 's', sourceDigest: 'b'.repeat(64), maskDir: null, cacheDir, sam: 'sam2', textPrompt: 'product', ports, samLock: <T>(work: () => Promise<T>) => work(), ...overrides };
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
  it('takes the complement when SAM 2.1 returns the backdrop for a box prompt', async () => {
    const sam2 = { segment: async (request: Sam2Request) => { expect(parseSam2Request(request)).not.toBeNull(); return sam2Response(request, [[BACKDROP, 0.97]]); } };
    const result = await segmentSource(input({ sam2 }));
    expect([result.route, result.status, result.candidate]).toEqual(['sam2-box', 'ok', 'sam2-box#0-complement']);
    expect(same(result.mask, PRODUCT)).toBe(true);
  });

  it('chooses among the multimask outputs by the scored rule, not by confidence alone', async () => {
    const sam2 = { segment: async (request: Sam2Request) => sam2Response(request, [[BACKDROP, 0.97], [PRODUCT, 0.61]]) };
    const result = await segmentSource(input({ sam2 }));
    expect(result.candidate).toBe('sam2-box#1');
    expect(same(result.mask, PRODUCT)).toBe(true);
  });

  it('retries SAM 2.1 with a point at the saliency centroid inside the saliency box when no box mask is sane', async () => {
    const prompts: Sam2Request['prompts'][] = [];
    const sam2 = { segment: async (request: Sam2Request) => {
      expect(parseSam2Request(request)).not.toBeNull();
      prompts.push(request.prompts);
      return sam2Response(request, prompts.length === 1 ? [[TOP_HALF, 0.9]] : [[PRODUCT, 0.8]]);
    } };
    const result = await segmentSource(input({ sam2 }));
    expect(prompts).toHaveLength(2);
    expect(prompts[1]!.foreground).toEqual([[(32 + 0.5) / W, (20 + 0.5) / H]]);
    expect(prompts[1]!.box).toEqual([[20 / W, 10 / H], [44 / W, 30 / H]]);
    expect([result.status, result.candidate]).toEqual(['ok', 'sam2-point#0']);
  });

  it('marks the segmentation uncertain, with a reason, when no candidate passes', async () => {
    const sam2 = { segment: async (request: Sam2Request) => sam2Response(request, [[TOP_HALF, 0.9]]) };
    const result = await segmentSource(input({ sam2 }));
    expect(result.status).toBe('uncertain');
    expect(result.reason).toMatch(/no mask candidate passed the polarity test \(4 tried\).*touches/);
    expect(result.mask).not.toBeNull();
  });

  it('tries the caller prompt, the per-image nouns, then the fixed nouns, and accepts only a sane SAM 3.1 mask', async () => {
    const texts: string[] = [];
    const sam31 = { segment: async (request: Sam31Request) => {
      expect(parseSam31Request(request)).not.toBeNull();
      if (request.mode !== 'text') throw new Error('text only');
      texts.push(request.text);
      return sam31Response(request, request.text === 'teapot' ? [[PRODUCT, 0.7]] : [[BACKDROP, 0.9]]);
    } };
    const sam2 = { segment: async (): Promise<Sam2Response> => { throw new Error('SAM 2.1 must not run when SAM 3.1 found a sane mask'); } };
    const result = await segmentSource(input({ sam31, sam2 }, { sam: 'sam31', extraPrompts: ['kettle', 'teapot'] }));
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
    expect((await segmentSource(input({ sam31 }, { sam: 'none' }))).route).toBe('border-flood');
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
    const result = await segmentSource({ ...input({}), source: { width, height, rgba } });
    expect(result.route).toBe('white-fast-path');
    // Not white: the median border colour is more than ΔE2000 10 from white.
    expect(whiteBorderFraction({ width: W, height: H, rgba: scene() })).toBe(0);
  });
});
