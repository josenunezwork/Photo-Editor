import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel } from './sceneModel';
import type { SceneModelTools, SceneRawSegmentMask } from './sceneModelTypes';
import * as specks from './scatteredSpecks';
import * as shadows from './objectShadowGrounding';

vi.mock('./scatteredSpecks', async importOriginal => {
  const actual = await importOriginal<typeof import('./scatteredSpecks')>();
  return { ...actual, findSmallDefects: vi.fn(actual.findSmallDefects) };
});
vi.mock('./objectShadowGrounding', async importOriginal => {
  const actual = await importOriginal<typeof import('./objectShadowGrounding')>();
  return { ...actual, detectAttachedObjectShadow: vi.fn(actual.detectAttachedObjectShadow) };
});

// A wood-grain table with light crumbs, a mug the request keeps, and one crumb planted on the mug. The mug is close
// enough in tone to the table that the tier-0 model finds no product, so only the asked keep-noun protects it.
const width = 240, height = 180;
const GOAL = 'Remove the crumbs on the table, keep the mug and the spoon.';
const mugCx = 120, mugCy = 90, mugR = 36;
const context = { goal: GOAL, primaryTarget: true as const, removalTarget: true as const };

function prng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function fixture() {
  const rand = prng(11);
  const n = width * height;
  const mug = new Uint8Array(n), spoon = new Uint8Array(n), table = new Uint8Array(n);
  const data = new Uint8Array(n * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const noise = Math.round(14 * Math.sin(y * 0.33 + 2.5 * Math.sin(x * 0.021)) + 6 * Math.sin(y * 1.7 + x * 0.05) + (rand() - 0.5) * 10);
    if ((x - mugCx) ** 2 + (y - mugCy) ** 2 <= mugR * mugR) {
      mug[i] = 255;
      data.set([108, 128, 78, 255], i * 4);
    } else if (x >= 190 && x < 226 && y >= 40 && y < 48) {
      spoon[i] = 255;
      data.set([150 + noise, 150 + noise, 155 + noise, 255], i * 4);
    } else {
      table[i] = 255;
      data.set([120 + noise, 80 + noise, 50 + noise, 255], i * 4);
    }
  }
  const dot = (cx: number, cy: number) => {
    const pixels: number[] = [];
    for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
      const i = y * width + x;
      data.set([225, 205, 165, 255], i * 4);
      pixels.push(i);
    }
    return pixels;
  };
  for (const [cx, cy] of [[20, 20], [60, 30], [30, 150], [200, 150], [170, 20], [220, 100], [80, 160], [15, 90]]) {
    dot(cx!, cy!);
  }
  const onMug = dot(mugCx + 10, mugCy - 8);
  return { data, mug, spoon, table, onMug };
}

const mask = (alpha: Uint8Array): SceneRawSegmentMask => ({ alpha, width, height, score: 0.95, scoreKind: 'predicted-iou' });

function scene(segmentText: SceneModelTools['segmentText']) {
  const f = fixture();
  const s = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, f.data)!, nativeSize: { width, height }, documentRevision: 'keep-nouns',
    tools: segmentText ? { segmentText } : {},
  })!;
  return { f, s };
}

/** FNV-1a over the result's status, reason and matte, so main's bytes can be pinned. */
function digest(result: { status: string; reason?: string }, alpha: Uint8Array | null): string {
  let h = 0x811c9dc5;
  const feed = (value: number) => { h ^= value & 0xff; h = Math.imul(h, 0x01000193) >>> 0; };
  for (const char of `${result.status}|${result.reason ?? ''}`) feed(char.charCodeAt(0));
  for (const value of alpha ?? []) feed(value);
  return h.toString(16);
}

async function crumbs(segmentText: SceneModelTools['segmentText'], signal?: AbortSignal) {
  const { f, s } = scene(segmentText);
  const result = await s.groundPartQuery('crumbs', { kind: 'find', noun: 'crumbs on the table', count: 'all' },
    signal, context);
  const alpha = result.status === 'resolved' ? s.getPart('crumbs')!.mask.resolveWorkingMask() : null;
  return { f, s, result, alpha };
}

const findSmallDefects = vi.mocked(specks.findSmallDefects);
const detectShadow = vi.mocked(shadows.detectAttachedObjectShadow);

afterEach(() => { findSmallDefects.mockClear(); detectShadow.mockClear(); });

describe('a speck removal whose kept objects the detector cannot answer for', () => {
  it('stops with a plain reason and searches nothing when the detector fails', async () => {
    const { f, result, alpha } = await crumbs(async () => { throw new Error('worker crashed'); });
    const mugSpeckInMatte = Boolean(alpha && f.onMug.some(i => alpha[i]! >= 128));
    expect({ status: result.status, findSmallDefects: findSmallDefects.mock.calls.length, mugSpeckInMatte })
      .toEqual({ status: 'missing', findSmallDefects: 0, mugSpeckInMatte: false });
    expect(result.status === 'missing' && result.reason).toMatch(/table.*detector|detector.*table/iu);
  });

  it('treats a null reply (unavailable or timed out) as no answer', async () => {
    const asked: string[] = [];
    const { result } = await crumbs(async noun => { asked.push(noun); return noun === 'table' ? [] : null; });
    expect(result.status).toBe('missing');
    expect(result.status === 'missing' && result.reason).toMatch(/mug/u);
    expect(asked).toEqual(['table', 'mug']);
    expect(findSmallDefects).not.toHaveBeenCalled();
  });

  it('treats a device without the detector as no answer', async () => {
    const { result } = await crumbs(undefined);
    expect(result.status).toBe('missing');
    expect(findSmallDefects).not.toHaveBeenCalled();
  });

  it('keeps main’s result exactly when the detector answers and finds nothing', async () => {
    const { result, alpha } = await crumbs(async () => []);
    expect(findSmallDefects).toHaveBeenCalledTimes(1);
    expect(digest(result, alpha)).toBe(EMPTY_DIGEST);
  });

  it('keeps main’s result exactly when the detector works', async () => {
    const f = fixture();
    const answers: Record<string, readonly SceneRawSegmentMask[]> = {
      mug: [mask(f.mug)], spoon: [mask(f.spoon)], table: [mask(f.table)],
    };
    const { result, alpha } = await crumbs(async noun => answers[noun] ?? []);
    expect(result.status).toBe('resolved');
    expect(f.onMug.some(i => alpha![i]! >= 128), 'the crumb on the kept mug').toBe(false);
    expect(digest(result, alpha)).toBe(WORKING_DIGEST);
  });

  it('still throws an abort', async () => {
    const controller = new AbortController();
    const run = crumbs(async (_noun, signal) => {
      controller.abort(new DOMException('stopped', 'AbortError'));
      signal.throwIfAborted();
      return [];
    }, controller.signal);
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(findSmallDefects).not.toHaveBeenCalled();
  });

  it('stops a scattered-defects query the same way when a kept noun gets no answer', async () => {
    const { s } = scene(async () => { throw new Error('timed out'); });
    const result = await s.groundPartQuery('specks', { kind: 'scattered-defects' }, undefined, context);
    expect(result.status).toBe('missing');
    expect(result.status === 'missing' && result.reason).toMatch(/mug/u);
    expect(findSmallDefects).not.toHaveBeenCalled();
  });

  it('does not run the shadow detector on a scattered-specks part', async () => {
    const f = fixture();
    const answers: Record<string, readonly SceneRawSegmentMask[]> = {
      mug: [mask(f.mug)], spoon: [mask(f.spoon)], table: [mask(f.table)],
    };
    const { result } = await crumbs(async noun => answers[noun] ?? []);
    expect(result.status).toBe('resolved');
    expect(detectShadow).toHaveBeenCalledTimes(0);
  });
});

// Pinned from main at 7cd5ee3c1 with the same inputs.
const EMPTY_DIGEST = '51ca36ae';
const WORKING_DIGEST = 'dbfdd091';
