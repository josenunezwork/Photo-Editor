import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeNoiseProfile, measurePhotoNoise } from '@/lib/photoNoise';
import { mergeInsideSelection } from './wholeLayerFilterMerge';
import type { WholeLayerFilterJobIdentity } from './wholeLayerFilterWorkerProtocol';

/**
 * The worker entry, exercised through the exact surface a real Worker gives it: one `message`
 * listener on the global scope, and `postMessage` with a transfer list.
 *
 * What this file is for is the *boundary*, not the pixel math — the kernels have their own tests.
 * It asserts that the entry resolves a closed operation key against its own registry, echoes the
 * caller's identity untouched, transfers rather than copies, and answers a closed reason instead
 * of throwing when anything is wrong.
 */

interface Posted { message: Record<string, unknown>; transfer: readonly Transferable[] }

const posted: Posted[] = [];
let deliver: (data: unknown) => void = () => { throw new Error('the worker registered no listener'); };

// The worker entry talks to its global scope. Under Vitest that scope is Node's, which has
// neither `addEventListener` nor a worker-shaped `postMessage`, so they are installed rather than
// spied on — and removed again afterwards so no other file inherits them.
const scope = globalThis as unknown as Record<string, unknown>;
let originalAdd: unknown;
let originalPost: unknown;

function identity(overrides: Partial<WholeLayerFilterJobIdentity> = {}): WholeLayerFilterJobIdentity {
  return { requestId: 1, generation: 0, documentId: 'doc-a', layerId: 'layer-1', revision: 4, ...overrides };
}

function request(method: string, width = 4, height = 4, id = identity()) {
  return {
    kind: 'run',
    height,
    identity: id,
    method,
    params: {},
    pixels: new ArrayBuffer(width * height * 4),
    width,
  };
}

beforeEach(async () => {
  posted.length = 0;
  originalAdd = scope.addEventListener;
  originalPost = scope.postMessage;
  scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
    if (type === 'message') deliver = (data: unknown) => { listener({ data }); };
  };
  scope.postMessage = (message: unknown, transfer: readonly Transferable[] = []) => {
    posted.push({ message: message as Record<string, unknown>, transfer });
  };

  vi.resetModules();
  await import('./wholeLayerFilter.worker');
});

afterEach(() => {
  if (originalAdd === undefined) delete scope.addEventListener; else scope.addEventListener = originalAdd;
  if (originalPost === undefined) delete scope.postMessage; else scope.postMessage = originalPost;
});

describe('the whole-layer filter worker entry', () => {
  it('runs a known operation and transfers the result buffer', () => {
    deliver(request('equalizeImage'));

    expect(posted).toHaveLength(1);
    const [reply] = posted;
    expect(reply.message.kind).toBe('ok');
    expect(reply.message.identity).toEqual(identity());
    expect(reply.message.width).toBe(4);
    expect(reply.message.height).toBe(4);
    // The reply's buffer must be the transferred one, not a copy left behind in the worker.
    expect(reply.transfer).toEqual([reply.message.pixels]);
    expect((reply.message.pixels as ArrayBuffer).byteLength).toBe(4 * 4 * 4);
  });

  it('echoes the caller identity byte for byte, inventing nothing', () => {
    const mine = identity({ requestId: 97, generation: 3, documentId: 'doc-z', layerId: 'layer-9', revision: 41 });
    deliver(request('equalizeImage', 2, 2, mine));

    expect(posted[0].message.identity).toEqual(mine);
  });

  it('answers a closed reason for an operation it does not have', () => {
    deliver(request('notAFilter'));

    expect(posted[0].message).toMatchObject({ kind: 'failed', reason: 'unknown-operation' });
    expect(posted[0].transfer).toEqual([]);
  });

  it('stays silent on a malformed message rather than replying to a job that does not exist', () => {
    deliver({ kind: 'run', method: 'equalizeImage' });
    deliver({ ...request('equalizeImage'), pixels: new ArrayBuffer(3) });
    deliver({ ...request('equalizeImage'), width: 0 });
    deliver('not an object');
    deliver(null);

    expect(posted).toEqual([]);
  });

  it('survives a kernel fault without reflecting its message', async () => {
    // A kernel that throws is induced deterministically rather than hunted for in a real filter:
    // what is under test is that the entry answers a CLOSED reason and keeps its message loop,
    // not which of the 22 happens to be fragile this month.
    vi.resetModules();
    vi.doMock('./wholeLayerFilterCoreRegistry', () => ({
      coreWorkerFilterSpec: () => ({ process: () => { throw new Error('secret internal detail'); } }),
    }));
    await import('./wholeLayerFilter.worker');

    deliver(request('equalizeImage'));

    expect(posted).toHaveLength(1);
    expect(posted[0].message).toEqual({ kind: 'failed', identity: identity(), reason: 'kernel-threw' });
    expect(JSON.stringify(posted[0].message)).not.toContain('secret internal detail');
    vi.doUnmock('./wholeLayerFilterCoreRegistry');
  });

  it('refuses to post pixels when a kernel returns the wrong dimensions', async () => {
    vi.resetModules();
    vi.doMock('./wholeLayerFilterCoreRegistry', () => ({
      coreWorkerFilterSpec: () => ({ process: () => ({ width: 3, height: 3, data: new Uint8ClampedArray(3 * 3 * 4) }) }),
    }));
    await import('./wholeLayerFilter.worker');

    deliver(request('equalizeImage'));

    expect(posted[0].message).toEqual({ kind: 'failed', identity: identity(), reason: 'bad-output' });
    expect(posted[0].transfer).toEqual([]);
    vi.doUnmock('./wholeLayerFilterCoreRegistry');
  });

  it('merges selection coverage inside the worker for single-worker run requests (solid and feathered)', () => {
    const width = 6;
    const height = 4;
    const src = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < src.length; i += 4) {
      src[i] = 40 + ((i >> 2) % 6) * 30;
      src[i + 1] = 80;
      src[i + 2] = 160;
      src[i + 3] = 255;
    }

    // Unclipped reference from the worker itself.
    deliver({
      kind: 'run',
      identity: identity({ requestId: 20 }),
      method: 'equalizeImage',
      params: {},
      width,
      height,
      pixels: src.slice().buffer,
    });
    const wholeOut = new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer);

    const rect = { x: 1, y: 1, w: 3, h: 2 };
    const mask = Uint8Array.from([0, 128, 255, 64, 192, 255]);
    const expectedSolid = mergeInsideSelection(src.slice(), wholeOut, width, { rect, bytes: null });
    const expectedFeathered = mergeInsideSelection(src.slice(), wholeOut, width, { rect, bytes: mask });

    deliver({
      kind: 'run',
      identity: identity({ requestId: 21 }),
      method: 'equalizeImage',
      params: {},
      width,
      height,
      pixels: src.slice().buffer,
      coverage: { rect, bytes: null },
    });
    deliver({
      kind: 'run',
      identity: identity({ requestId: 22 }),
      method: 'equalizeImage',
      params: {},
      width,
      height,
      pixels: src.slice().buffer,
      coverage: { rect, bytes: mask.slice().buffer },
    });

    expect(posted).toHaveLength(3);
    expect(new Uint8ClampedArray(posted[1]!.message.pixels as ArrayBuffer)).toEqual(expectedSolid);
    expect(new Uint8ClampedArray(posted[2]!.message.pixels as ArrayBuffer)).toEqual(expectedFeathered);

    // Out-of-bounds coverage stays silent as a malformed request.
    deliver({
      kind: 'run',
      identity: identity({ requestId: 23 }),
      method: 'equalizeImage',
      params: {},
      width,
      height,
      pixels: src.slice().buffer,
      coverage: { rect: { x: 4, y: 0, w: 4, h: 2 }, bytes: null },
    });
    expect(posted).toHaveLength(3);
  });

  it('holds every pixel alpha byte-exact when preserveAlpha is set (including Pixel Art and Pixel Sort)', async () => {
    const width = 16;
    const height = 16;
    const cutout = () => {
      const pixels = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          const inside = x >= 4 && x < 12 && y >= 4 && y < 12;
          const edge = inside && (x === 4 || y === 4);
          pixels[i] = inside ? 40 + ((x * 23) & 127) : 180;
          pixels[i + 1] = inside ? 90 + ((y * 19) & 127) : 12;
          pixels[i + 2] = inside ? 140 : 240;
          pixels[i + 3] = edge ? 128 : inside ? 255 : 0;
        }
      }
      return pixels;
    };
    const original = cutout();

    // Without preserveAlpha, Pixel Art and Pixel Sort both alter transparency on a cut-out.
    deliver({ ...request('pixelArtImage', width, height), params: { targetSize: 8, colors: 8 }, pixels: cutout().buffer });
    deliver({ ...request('pixelSortImage', width, height), params: { direction: 'horizontal', low: 0, high: 255, ascending: true }, pixels: cutout().buffer });
    const unlockedArt = new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer);
    const unlockedSort = new Uint8ClampedArray(posted[1]!.message.pixels as ArrayBuffer);
    expect(Array.from(unlockedArt).some((v, i) => i % 4 === 3 && v !== original[i])).toBe(true);
    expect(Array.from(unlockedSort).some((v, i) => i % 4 === 3 && v !== original[i])).toBe(true);

    // With preserveAlpha (Lock Transparent Pixels), alpha stays byte-exact and clear pixels stay untouched.
    posted.length = 0;
    const cases: Array<[string, Record<string, boolean | number | string>]> = [
      ['pixelArtImage', { targetSize: 8, colors: 8 }],
      ['pixelArtImage', { targetSize: 32, colors: 8 }],
      ['pixelSortImage', { direction: 'horizontal', low: 0, high: 255, ascending: true }],
      ['pixelSortImage', { direction: 'vertical', low: 0, high: 255, ascending: false }],
      ['halftoneImage', { cellSize: 4 }],
      ['stippleImage', { density: 50, iterations: 1, dotRadius: 1.5, seed: 1 }],
      ['lowPolyImage', { cellSize: 6, jitter: 0.4, edgePoints: 0, seed: 1 }],
      ['crosshatchImage', { spacing: 4, lineWidth: 1 }],
      ['inkSketch', { sigma: 1, k: 1.6, sharpen: 1, epsilon: 0.5, phi: 10 }],
      ['cannyEdges', { sigma: 1, highPercentile: 0.85, lowRatio: 0.4 }],
      ['generateNormalMap', { strength: 2 }],
      ['equalizeImage', {}],
      ['quantizeColors', { colors: 8 }],
      ['ditherImage', { colors: 8 }],
      ['superpixelMosaic', { regionSize: 6, compactness: 10, iterations: 2 }],
      ['oilPaintImage', { radius: 2, tensorRadius: 1, anisotropy: 1 }],
      ['anisotropicSmooth', { iterations: 2, kappa: 20, lambda: 0.2 }],
      ['tvDenoise', { lambda: 0.1, iterations: 4 }],
      ['medianDenoise', { radius: 1 }],
    ];
    for (const [method, params] of cases) {
      const expectedCount = posted.length + 1;
      deliver({ ...request(method, width, height), params, pixels: cutout().buffer, preserveAlpha: true });
      await vi.waitFor(() => expect(posted).toHaveLength(expectedCount));
      const reply = posted.at(-1)!.message;
      expect(reply.kind, method).toBe('ok');
      const out = new Uint8ClampedArray(reply.pixels as ArrayBuffer);
      for (let i = 0; i < original.length; i += 4) {
        expect(out[i + 3], `${method} alpha@${i}`).toBe(original[i + 3]);
        if (original[i + 3] === 0) {
          expect([out[i], out[i + 1], out[i + 2]], `${method} clear-rgb@${i}`).toEqual([original[i], original[i + 1], original[i + 2]]);
        }
      }
    }

    // Single-worker and banded paths match byte-for-byte with a feathered selection and preserveAlpha.
    const rect = { x: 2, y: 2, w: 12, h: 12 };
    const mask = new Uint8Array(rect.w * rect.h);
    for (let i = 0; i < mask.length; i += 1) mask[i] = i % 3 === 0 ? 128 : 255;
    posted.length = 0;
    deliver({
      ...request('pixelArtImage', width, height),
      params: { targetSize: 8, colors: 8 },
      pixels: cutout().buffer,
      coverage: { rect, bytes: mask.slice().buffer },
      preserveAlpha: true,
    });
    deliver({
      kind: 'run-band',
      identity: identity({ requestId: 99 }),
      stage: 0,
      bandIndex: 0,
      method: 'pixelArtImage',
      params: { targetSize: 8, colors: 8 },
      width,
      height,
      trimTop: 0,
      keepHeight: height,
      pixels: cutout().buffer,
      coverage: { rect, bytes: mask.slice().buffer },
      preserveAlpha: true,
    });
    await vi.waitFor(() => expect(posted).toHaveLength(2));
    expect(new Uint8ClampedArray(posted[0]!.message.pixels as ArrayBuffer))
      .toEqual(new Uint8ClampedArray(posted[1]!.message.pixels as ArrayBuffer));
  });
});

describe('the photo-layer filter worker entry', () => {
  beforeEach(async () => {
    posted.length = 0;
    vi.resetModules();
    await import('./photoLayerFilter.worker');
  });

  it('runs light-repair operations and rejects operations owned by the other workers', () => {
    deliver({ ...request('photoDehaze'), params: { patchRadius: 7, omega: 0.5, smoothRadius: 24 } });
    expect(posted).toHaveLength(1);
    expect(posted[0]!.message.kind).toBe('ok');
    expect(posted[0]!.transfer).toEqual([posted[0]!.message.pixels]);

    deliver(request('equalizeImage'));
    expect(posted[1]!.message).toMatchObject({ kind: 'failed', reason: 'unknown-operation' });

    deliver(request('reducePhotoNoise'));
    expect(posted[2]!.message).toMatchObject({ kind: 'failed', reason: 'unknown-operation' });
  });

  it('holds every pixel alpha byte-exact for all photo-layer filters when preserveAlpha is set', async () => {
    const width = 16;
    const height = 16;
    const cutout = () => {
      const pixels = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          const inside = x >= 4 && x < 12 && y >= 4 && y < 12;
          const edge = inside && (x === 4 || y === 4);
          pixels[i] = inside ? 40 + ((x * 23) & 127) : 180;
          pixels[i + 1] = inside ? 90 + ((y * 19) & 127) : 12;
          pixels[i + 2] = inside ? 140 : 240;
          pixels[i + 3] = edge ? 128 : inside ? 255 : 0;
        }
      }
      return pixels;
    };
    const original = cutout();
    const cases: Array<[string, Record<string, boolean | number | string>]> = [
      ['adaptiveEqualize', { tiles: 2, clipLimit: 2.5 }],
      ['dehazeImage', { patchRadius: 3, omega: 0.7, smoothRadius: 8 }],
      ['photoDehaze', { patchRadius: 3, omega: 0.7, smoothRadius: 8 }],
      ['surfaceBlur', { radius: 2, rangeSigma: 25 }],
      ['denoiseImage', { patchRadius: 1, searchRadius: 2, h: 12 }],
      ['retinexImage', { alpha: 125, beta: 46, clip: 1 }],
      ['evenLighting', { alpha: 125, beta: 46, clip: 1 }],
    ];
    for (const [method, params] of cases) {
      const expectedCount = posted.length + 1;
      deliver({ ...request(method, width, height), params, pixels: cutout().buffer, preserveAlpha: true });
      await vi.waitFor(() => expect(posted).toHaveLength(expectedCount));
      const reply = posted.at(-1)!.message;
      expect(reply.kind, method).toBe('ok');
      const out = new Uint8ClampedArray(reply.pixels as ArrayBuffer);
      for (let i = 0; i < original.length; i += 4) {
        expect(out[i + 3], `${method} alpha@${i}`).toBe(original[i + 3]);
        if (original[i + 3] === 0) {
          expect([out[i], out[i + 1], out[i + 2]], `${method} clear-rgb@${i}`).toEqual([original[i], original[i + 1], original[i + 2]]);
        }
      }
    }
  });
});

describe('the photo-noise filter worker entry', () => {
  beforeEach(async () => {
    posted.length = 0;
    vi.resetModules();
    await import('./photoNoiseFilter.worker');
  });

  it('measures photo noise in the worker and transfers the original buffer back without copying', () => {
    const width = 24;
    const height = 24;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = (i * 13) & 255;
      pixels[i + 1] = (i * 29) & 255;
      pixels[i + 2] = (i * 47) & 255;
      pixels[i + 3] = 255;
    }
    const expectedNoise = encodeNoiseProfile(measurePhotoNoise({ width, height, data: pixels }));
    const buffer = pixels.buffer;

    deliver({
      kind: 'measure-noise',
      identity: identity({ requestId: 11 }),
      width,
      height,
      pixels: buffer,
    });

    expect(posted).toHaveLength(1);
    const [reply] = posted;
    expect(reply.message.kind).toBe('noise-ok');
    expect(reply.message.identity).toEqual(identity({ requestId: 11 }));
    expect(reply.message.noise).toBe(expectedNoise);
    expect(reply.message.pixels).toBe(buffer);
    expect(reply.transfer).toEqual([buffer]);
  });

  it('detects 8×8 JPEG block seams in measure-noise, repairs them in reducePhotoNoise, and leaves non-grid rasters byte-identical', async () => {
    const width = 64;
    const height = 64;
    // Clean sharp luma edge with 4:2:0-style chroma bleed but NO 8×8 grid: must bypass JPEG repair completely.
    const cleanChromaBleed = new Uint8ClampedArray(width * height * 4);
    // Blocked image: varied non-periodic 8×8 quantized blocks (like real JPEG, not a repeating tile pattern).
    const blocked = new Uint8ClampedArray(width * height * 4);
    // Flat regular 8×8 checkerboard tile pattern: must be rejected as a regular pattern, not JPEG damage.
    const regularTiles = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const by = y >> 3;
      for (let x = 0; x < width; x += 1) {
        const bx = x >> 3;
        const i = (y * width + x) * 4;
        const onRight = x >= 31;
        const nearEdge = Math.abs(x - 31) <= 2;
        cleanChromaBleed[i] = onRight ? 210 : 60;
        cleanChromaBleed[i + 1] = nearEdge ? 120 : onRight ? 200 : 65;
        cleanChromaBleed[i + 2] = nearEdge ? 190 : onRight ? 180 : 90;
        cleanChromaBleed[i + 3] = 255;
        const blk = 96 + ((bx * 7 + by * 11 + ((bx * by + bx) % 5) * 5) % 19);
        blocked[i] = blk; blocked[i + 1] = blk; blocked[i + 2] = blk; blocked[i + 3] = 255;
        const tile = 100 + (((bx + by) & 1) * 12);
        regularTiles[i] = tile; regularTiles[i + 1] = tile; regularTiles[i + 2] = tile; regularTiles[i + 3] = 255;
      }
    }

    deliver({ kind: 'measure-noise', identity: identity({ requestId: 20 }), width, height, pixels: cleanChromaBleed.slice().buffer });
    expect(posted.at(-1)!.message.kind).toBe('noise-ok');
    expect(posted.at(-1)!.message.jpegRepair).toBeUndefined();

    deliver({ kind: 'measure-noise', identity: identity({ requestId: 25 }), width, height, pixels: regularTiles.slice().buffer });
    expect(posted.at(-1)!.message.kind).toBe('noise-ok');
    expect(posted.at(-1)!.message.jpegRepair).toBeUndefined();

    deliver({ kind: 'measure-noise', identity: identity({ requestId: 21 }), width, height, pixels: blocked.slice().buffer });
    expect(posted.at(-1)!.message.kind).toBe('noise-ok');
    expect(typeof posted.at(-1)!.message.jpegRepair).toBe('string');
    expect((posted.at(-1)!.message.jpegRepair as string).length).toBeGreaterThan(0);

    // Non-grid raster: auto-measured reducePhotoNoise matches explicit jpegRepair='' byte for byte.
    const countClean = posted.length;
    deliver({
      ...request('reducePhotoNoise', width, height, identity({ requestId: 22 })),
      params: { patchRadius: 1, searchRadius: 2, h: 32 },
      pixels: cleanChromaBleed.slice().buffer,
    });
    deliver({
      ...request('reducePhotoNoise', width, height, identity({ requestId: 23 })),
      params: { patchRadius: 1, searchRadius: 2, h: 32, jpegRepair: '' },
      pixels: cleanChromaBleed.slice().buffer,
    });
    await vi.waitFor(() => expect(posted).toHaveLength(countClean + 2));
    expect(new Uint8ClampedArray(posted[countClean]!.message.pixels as ArrayBuffer))
      .toEqual(new Uint8ClampedArray(posted[countClean + 1]!.message.pixels as ArrayBuffer));

    const beforeCount = posted.length;
    deliver({
      ...request('reducePhotoNoise', width, height, identity({ requestId: 24 })),
      params: { patchRadius: 1, searchRadius: 2, h: 32 },
      pixels: blocked.slice().buffer,
    });
    await vi.waitFor(() => expect(posted).toHaveLength(beforeCount + 1));
    const repaired = new Uint8ClampedArray(posted.at(-1)!.message.pixels as ArrayBuffer);
    // Seam step between col 7 and col 8 must shrink after JPEG deblocking.
    const seamBefore = Math.abs(blocked[(16 * width + 8) * 4]! - blocked[(16 * width + 7) * 4]!);
    const seamAfter = Math.abs(repaired[(16 * width + 8) * 4]! - repaired[(16 * width + 7) * 4]!);
    expect(seamAfter).toBeLessThan(seamBefore);
  });

  it('holds every pixel alpha byte-exact for reducePhotoNoise when preserveAlpha is set', async () => {
    const width = 16;
    const height = 16;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const inside = x >= 4 && x < 12 && y >= 4 && y < 12;
        const edge = inside && (x === 4 || y === 4);
        pixels[i] = inside ? 40 + ((x * 23) & 127) : 180;
        pixels[i + 1] = inside ? 90 + ((y * 19) & 127) : 12;
        pixels[i + 2] = inside ? 140 : 240;
        pixels[i + 3] = edge ? 128 : inside ? 255 : 0;
      }
    }
    const beforeCount = posted.length;
    deliver({
      ...request('reducePhotoNoise', width, height),
      params: { patchRadius: 1, searchRadius: 2, h: 16 },
      pixels: pixels.slice().buffer,
      preserveAlpha: true,
    });
    await vi.waitFor(() => expect(posted).toHaveLength(beforeCount + 1));
    const out = new Uint8ClampedArray(posted.at(-1)!.message.pixels as ArrayBuffer);
    for (let i = 0; i < pixels.length; i += 4) {
      expect(out[i + 3]).toBe(pixels[i + 3]);
      if (pixels[i + 3] === 0) {
        expect([out[i], out[i + 1], out[i + 2]]).toEqual([pixels[i], pixels[i + 1], pixels[i + 2]]);
      }
    }
  });
});
